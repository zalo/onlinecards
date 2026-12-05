// @ts-check
/**
 * PhysX physics integration for the TTS server.
 * Ported from the parent branch's src/server.js PhysX implementation.
 *
 * Creates rigid bodies for game objects, handles grab/drag via D6 joints,
 * and steps the simulation at 120Hz substeps.
 */

import PhysXInit from '../../assets/physx/physx-js-webidl.mjs';
import physxWasm from '../../assets/physx/physx-js-webidl.wasm';
import { asWebEnvironment } from '../web-env.js';

// Default half-extents for common object types
const HALF_EXTENTS = {
  Card:     { x: 0.5,  y: 0.01, z: 0.7  },
  Deck:     { x: 0.5,  y: 0.1,  z: 0.7  },
  Die_6:    { x: 0.25, y: 0.25, z: 0.25 },
  Chip_100: { x: 0.3,  y: 0.05, z: 0.3  },
  default:  { x: 0.3,  y: 0.15, z: 0.3  },
};

// Table dimensions
const TH_X = 4.0, TH_Y = 0.5, TH_Z = 3.0;
const GRAB_Y = 0.5;

/**
 * @typedef {import("./api/object.js").TTSObject} TTSObject
 */

export class PhysicsWorld {
  constructor() {
    this.px = null;
    this.pxPhysics = null;
    this.pxScene = null;
    this.pxMaterial = null;
    this.pxFilterData = null;
    this.pxShapeFlags = null;
    this.pxTmpVec = null;
    this.pxTmpQuat = null;
    this.pxTmpPose = null;
    this.lastPhysTime = 0;

    /** @type {Map<string, any>} guid -> PhysX rigid body */
    this.bodies = new Map();

    /** @type {Map<string, {anchor: any, joints: any[], guids: string[]}>} playerId -> grab state */
    this.grabs = new Map();

    this.initialized = false;
  }

  async init() {
    this.px = await asWebEnvironment(() => PhysXInit({
      instantiateWasm: (/** @type {any} */ imports, /** @type {any} */ callback) => {
        const instance = new WebAssembly.Instance(physxWasm, imports);
        callback(instance);
        return instance.exports;
      }
    }));

    const version = this.px.PHYSICS_VERSION;
    const allocator = new this.px.PxDefaultAllocator();
    const errorCb = new this.px.PxDefaultErrorCallback();
    const foundation = this.px.CreateFoundation(version, allocator, errorCb);

    const tolerances = new this.px.PxTolerancesScale();
    this.pxPhysics = this.px.CreatePhysics(version, foundation, tolerances);

    const gravity = new this.px.PxVec3(0, -9.81, 0);
    const sceneDesc = new this.px.PxSceneDesc(tolerances);
    sceneDesc.set_gravity(gravity);
    sceneDesc.set_cpuDispatcher(this.px.DefaultCpuDispatcherCreate(0));
    sceneDesc.set_filterShader(this.px.DefaultFilterShader());
    this.pxScene = this.pxPhysics.createScene(sceneDesc);

    this.pxMaterial = this.pxPhysics.createMaterial(0.6, 0.6, 0.15);
    this.pxFilterData = new this.px.PxFilterData(1, 1, 0, 0);
    this.pxShapeFlags = new this.px.PxShapeFlags(
      this.px.PxShapeFlagEnum.eSCENE_QUERY_SHAPE |
      this.px.PxShapeFlagEnum.eSIMULATION_SHAPE
    );

    // Reusable temp objects
    this.pxTmpVec = new this.px.PxVec3(0, 0, 0);
    this.pxTmpQuat = new this.px.PxQuat(0, 0, 0, 1);
    this.pxTmpPose = new this.px.PxTransform(this.pxTmpVec, this.pxTmpQuat);
    this.lastPhysTime = Date.now();

    this._createStaticGeometry();
    this.initialized = true;
    console.log("[Physics] PhysX initialized");
  }

  _createStaticGeometry() {
    // Table surface
    this._addStaticBox(0, -TH_Y, 0, TH_X, TH_Y, TH_Z);
    // Walls
    const wt = 0.1, wh = 1.0;
    this._addStaticBox(-TH_X - wt, wh / 2, 0,    wt, wh / 2, TH_Z);
    this._addStaticBox( TH_X + wt, wh / 2, 0,    wt, wh / 2, TH_Z);
    this._addStaticBox(0, wh / 2, -TH_Z - wt,    TH_X, wh / 2, wt);
    this._addStaticBox(0, wh / 2,  TH_Z + wt,    TH_X, wh / 2, wt);
  }

  _addStaticBox(x, y, z, hx, hy, hz) {
    const geom = new this.px.PxBoxGeometry(hx, hy, hz);
    const v = new this.px.PxVec3(x, y, z);
    const q = new this.px.PxQuat(0, 0, 0, 1);
    const pose = new this.px.PxTransform(v, q);
    const shape = this.pxPhysics.createShape(geom, this.pxMaterial, true, this.pxShapeFlags);
    shape.setSimulationFilterData(this.pxFilterData);
    const actor = this.pxPhysics.createRigidStatic(pose);
    actor.attachShape(shape);
    this.pxScene.addActor(actor);
  }

  /**
   * Create a physics body for a TTS object.
   * @param {TTSObject} obj
   */
  createBody(obj) {
    if (!this.initialized || this.bodies.has(obj.guid)) return;

    const he = HALF_EXTENTS[obj.type] || HALF_EXTENTS.default;
    // Scale half-extents by object scale
    const hx = he.x * (obj.scale?.x || 1);
    const hy = he.y * (obj.scale?.y || 1);
    const hz = he.z * (obj.scale?.z || 1);

    const geom = new this.px.PxBoxGeometry(hx, hy, hz);
    const v = new this.px.PxVec3(obj.position.x, obj.position.y, obj.position.z);
    // Convert euler degrees to quaternion
    const quat = eulerToQuat(obj.rotation.x, obj.rotation.y, obj.rotation.z);
    const q = new this.px.PxQuat(quat.x, quat.y, quat.z, quat.w);
    const pose = new this.px.PxTransform(v, q);

    const shape = this.pxPhysics.createShape(geom, this.pxMaterial, true, this.pxShapeFlags);
    shape.setSimulationFilterData(this.pxFilterData);

    let body;
    if (obj.locked) {
      body = this.pxPhysics.createRigidStatic(pose);
    } else {
      body = this.pxPhysics.createRigidDynamic(pose);
      this.px.PxRigidBodyExt.prototype.updateMassAndInertia(body, obj.mass || 10.0);
      body.setLinearDamping(obj.drag || 0.3);
      body.setAngularDamping(obj.angular_drag || 0.4);
      body.setSolverIterationCounts(8, 8);

      if (!obj.use_gravity) {
        body.setActorFlag(this.px.PxActorFlagEnum.eDISABLE_GRAVITY, true);
      }
    }
    body.attachShape(shape);
    this.pxScene.addActor(body);
    this.bodies.set(obj.guid, body);
  }

  /**
   * Remove a physics body.
   * @param {string} guid
   */
  removeBody(guid) {
    const body = this.bodies.get(guid);
    if (body) {
      this.pxScene.removeActor(body);
      this.bodies.delete(guid);
    }
  }

  /**
   * Step the physics simulation.
   * @returns {boolean} Whether any bodies moved
   */
  step() {
    if (!this.initialized) return false;
    const now = Date.now();
    let dt = Math.min((now - this.lastPhysTime) / 1000, 0.05);
    this.lastPhysTime = now;
    if (dt <= 0) return false;

    // 120Hz substeps
    const substep = 1 / 120;
    let remaining = dt;
    while (remaining > 0.0001) {
      const step = Math.min(remaining, substep);
      this.pxScene.simulate(step);
      this.pxScene.fetchResults(true);
      remaining -= step;
    }

    return true;
  }

  /**
   * Sync physics state back to TTS objects.
   * @param {Map<string, TTSObject>} objects
   * @returns {boolean} Whether any objects were updated
   */
  syncToObjects(objects) {
    let anyUpdated = false;
    for (const [guid, body] of this.bodies) {
      const obj = objects.get(guid);
      if (!obj || obj.locked) continue;

      // Skip sleeping bodies
      if (body.isSleeping && body.isSleeping()) continue;

      const pose = body.getGlobalPose();
      const p = pose.get_p();
      const q = pose.get_q();

      obj.position.x = p.get_x();
      obj.position.y = p.get_y();
      obj.position.z = p.get_z();

      // Convert quaternion to euler for network sync
      const euler = quatToEuler(q.get_x(), q.get_y(), q.get_z(), q.get_w());
      obj.rotation.x = euler.x;
      obj.rotation.y = euler.y;
      obj.rotation.z = euler.z;

      // Detect face-down from quaternion
      const qx = q.get_x(), qz = q.get_z();
      obj.is_face_down = (1 - 2 * (qx * qx + qz * qz)) <= 0;

      // Reset fallen objects
      if (p.get_y() < -3) {
        this.pxTmpVec.set_x(0); this.pxTmpVec.set_y(1); this.pxTmpVec.set_z(0);
        this.pxTmpQuat.set_x(0); this.pxTmpQuat.set_y(0);
        this.pxTmpQuat.set_z(0); this.pxTmpQuat.set_w(1);
        this.pxTmpPose.set_p(this.pxTmpVec);
        this.pxTmpPose.set_q(this.pxTmpQuat);
        body.setGlobalPose(this.pxTmpPose);
        this.pxTmpVec.set_x(0); this.pxTmpVec.set_y(0); this.pxTmpVec.set_z(0);
        body.setLinearVelocity(this.pxTmpVec);
        body.setAngularVelocity(this.pxTmpVec);
      }

      obj.needsUpdate = true;
      anyUpdated = true;
    }
    return anyUpdated;
  }

  // ── Grab / Move / Release via D6 joints ──

  /**
   * Grab an object (attach it to a kinematic anchor via D6 joint).
   * @param {string} playerId
   * @param {string} guid
   * @param {{x:number,y:number,z:number}} cursorPos
   */
  grab(playerId, guid, cursorPos) {
    this.release(playerId); // release previous grab

    const body = this.bodies.get(guid);
    if (!body) return;

    // Create kinematic anchor at cursor position
    const av = new this.px.PxVec3(cursorPos.x, GRAB_Y, cursorPos.z);
    // Match orientation of grabbed body
    const bodyQ = body.getGlobalPose().get_q();
    const qx = bodyQ.get_x(), qz = bodyQ.get_z();
    const uy = 1 - 2 * (qx * qx + qz * qz);
    const aq = uy > 0
      ? new this.px.PxQuat(0, 0, 0, 1)
      : new this.px.PxQuat(0, 0, 1, 0);

    const anchor = this.pxPhysics.createRigidDynamic(new this.px.PxTransform(av, aq));
    anchor.setRigidBodyFlag(this.px.PxRigidBodyFlagEnum.eKINEMATIC, true);
    this.pxScene.addActor(anchor);

    // Create D6 joint
    const bp = body.getGlobalPose().get_p();
    const ox = bp.get_x() - cursorPos.x;
    const oz = bp.get_z() - cursorPos.z;

    const anchorFrame = new this.px.PxTransform(
      new this.px.PxVec3(ox, 0, oz), new this.px.PxQuat(0, 0, 0, 1));
    const bodyFrame = new this.px.PxTransform(this.px.PxIDENTITYEnum.PxIdentity);
    const joint = this.px.D6JointCreate(this.pxPhysics, anchor, anchorFrame, body, bodyFrame);

    joint.setMotion(this.px.PxD6AxisEnum.eX,      this.px.PxD6MotionEnum.eFREE);
    joint.setMotion(this.px.PxD6AxisEnum.eY,      this.px.PxD6MotionEnum.eFREE);
    joint.setMotion(this.px.PxD6AxisEnum.eZ,      this.px.PxD6MotionEnum.eFREE);
    joint.setMotion(this.px.PxD6AxisEnum.eTWIST,  this.px.PxD6MotionEnum.eFREE);
    joint.setMotion(this.px.PxD6AxisEnum.eSWING1, this.px.PxD6MotionEnum.eFREE);
    joint.setMotion(this.px.PxD6AxisEnum.eSWING2, this.px.PxD6MotionEnum.eFREE);

    const linDrive = new this.px.PxD6JointDrive(800, 120, Infinity, true);
    joint.setDrive(this.px.PxD6DriveEnum.eX, linDrive);
    joint.setDrive(this.px.PxD6DriveEnum.eY, linDrive);
    joint.setDrive(this.px.PxD6DriveEnum.eZ, linDrive);
    const angDrive = new this.px.PxD6JointDrive(1000, 150, Infinity, true);
    joint.setDrive(this.px.PxD6DriveEnum.eSLERP, angDrive);

    body.wakeUp();
    this.grabs.set(playerId, { anchor, joints: [joint], guids: [guid] });
  }

  /**
   * Move the grab anchor to follow the cursor.
   * @param {string} playerId
   * @param {{x:number,y:number,z:number}} cursorPos
   */
  move(playerId, cursorPos) {
    const grab = this.grabs.get(playerId);
    if (!grab) return;

    this.pxTmpVec.set_x(cursorPos.x);
    this.pxTmpVec.set_y(GRAB_Y);
    this.pxTmpVec.set_z(cursorPos.z);
    this.pxTmpPose.set_p(this.pxTmpVec);
    // Keep current anchor orientation
    grab.anchor.setKinematicTarget(this.pxTmpPose);

    // Wake grabbed bodies
    for (const guid of grab.guids) {
      const body = this.bodies.get(guid);
      if (body) body.wakeUp();
    }
  }

  /**
   * Release the grabbed object.
   * @param {string} playerId
   * @returns {string[]} GUIDs of released objects
   */
  release(playerId) {
    const grab = this.grabs.get(playerId);
    if (!grab) return [];

    for (const j of grab.joints) j.release();
    this.pxScene.removeActor(grab.anchor);

    // Wake released bodies so they fall with physics
    for (const guid of grab.guids) {
      const body = this.bodies.get(guid);
      if (body && body.wakeUp) body.wakeUp();
    }

    const guids = grab.guids;
    this.grabs.delete(playerId);
    return guids;
  }

  /**
   * Apply an impulse to an object (e.g. for dealing/flinging cards).
   * @param {string} guid
   * @param {{x:number,y:number,z:number}} velocity
   */
  setVelocity(guid, velocity) {
    const body = this.bodies.get(guid);
    if (!body) return;
    this.pxTmpVec.set_x(velocity.x);
    this.pxTmpVec.set_y(velocity.y);
    this.pxTmpVec.set_z(velocity.z);
    body.setLinearVelocity(this.pxTmpVec);
    body.wakeUp();
  }

  /**
   * Teleport an object to a new position.
   * @param {string} guid
   * @param {{x:number,y:number,z:number}} pos
   * @param {{x:number,y:number,z:number}} [rot] - euler degrees
   */
  setPosition(guid, pos, rot) {
    const body = this.bodies.get(guid);
    if (!body) return;
    this.pxTmpVec.set_x(pos.x); this.pxTmpVec.set_y(pos.y); this.pxTmpVec.set_z(pos.z);
    if (rot) {
      const q = eulerToQuat(rot.x, rot.y, rot.z);
      this.pxTmpQuat.set_x(q.x); this.pxTmpQuat.set_y(q.y);
      this.pxTmpQuat.set_z(q.z); this.pxTmpQuat.set_w(q.w);
    }
    this.pxTmpPose.set_p(this.pxTmpVec);
    this.pxTmpPose.set_q(this.pxTmpQuat);
    body.setGlobalPose(this.pxTmpPose);
    // Zero velocity
    this.pxTmpVec.set_x(0); this.pxTmpVec.set_y(0); this.pxTmpVec.set_z(0);
    body.setLinearVelocity(this.pxTmpVec);
    body.setAngularVelocity(this.pxTmpVec);
    body.wakeUp();
  }

  /** @param {string} playerId */
  hasGrab(playerId) { return this.grabs.has(playerId); }

  /** @param {string} playerId */
  getGrabbedGuids(playerId) { return this.grabs.get(playerId)?.guids || []; }
}

// ── Math helpers ──

/** Convert euler angles (degrees) to quaternion */
function eulerToQuat(xDeg, yDeg, zDeg) {
  const x = xDeg * Math.PI / 360; // half-angle
  const y = yDeg * Math.PI / 360;
  const z = zDeg * Math.PI / 360;
  const cx = Math.cos(x), sx = Math.sin(x);
  const cy = Math.cos(y), sy = Math.sin(y);
  const cz = Math.cos(z), sz = Math.sin(z);
  return {
    x: sx * cy * cz - cx * sy * sz,
    y: cx * sy * cz + sx * cy * sz,
    z: cx * cy * sz - sx * sy * cz,
    w: cx * cy * cz + sx * sy * sz,
  };
}

/** Convert quaternion to euler angles (degrees) */
function quatToEuler(qx, qy, qz, qw) {
  // Roll (X)
  const sinr = 2 * (qw * qx + qy * qz);
  const cosr = 1 - 2 * (qx * qx + qy * qy);
  const roll = Math.atan2(sinr, cosr);
  // Pitch (Y)
  const sinp = 2 * (qw * qy - qz * qx);
  const pitch = Math.abs(sinp) >= 1 ? Math.sign(sinp) * Math.PI / 2 : Math.asin(sinp);
  // Yaw (Z)
  const siny = 2 * (qw * qz + qx * qy);
  const cosy = 1 - 2 * (qy * qy + qz * qz);
  const yaw = Math.atan2(siny, cosy);
  return {
    x: roll * 180 / Math.PI,
    y: pitch * 180 / Math.PI,
    z: yaw * 180 / Math.PI,
  };
}
