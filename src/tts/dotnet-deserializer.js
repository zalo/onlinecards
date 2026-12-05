// @ts-check
/**
 * Minimal .NET BinaryFormatter deserializer for TTS save files.
 *
 * TTS Workshop mods from ~2014-2016 use .NET BinaryFormatter serialization.
 * This parser reads the binary format and extracts the game state as JS objects.
 *
 * Reference: https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-nrbf/
 *
 * .NET BinaryFormatter record types:
 *   0  SerializedStreamHeader
 *   1  ClassWithId
 *   2  SystemClassWithMembers (unused in TTS)
 *   3  ClassWithMembers (unused in TTS)
 *   4  SystemClassWithMembersAndTypes
 *   5  ClassWithMembersAndTypes
 *   6  BinaryObjectString
 *   7  BinaryArray
 *   8  MemberPrimitiveTyped
 *   9  MemberReference
 *  10  ObjectNull
 *  11  MessageEnd
 *  12  BinaryLibrary
 *  13  ObjectNullMultiple256
 *  14  ObjectNullMultiple
 *  15  ArraySinglePrimitive
 *  16  ArraySingleObject
 *  17  ArraySingleString
 */

class BinaryReader {
  /**
   * @param {ArrayBuffer} buffer
   */
  constructor(buffer) {
    this.view = new DataView(buffer);
    this.bytes = new Uint8Array(buffer);
    this.pos = 0;
  }

  readByte() { return this.bytes[this.pos++]; }
  readInt32() {
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }
  readUInt32() {
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  readInt16() {
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  readFloat() {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  readDouble() {
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }
  readBoolean() { return this.readByte() !== 0; }
  readInt64() {
    // Read as two 32-bit, return as number (loses precision for large values)
    const lo = this.readUInt32();
    const hi = this.readInt32();
    return hi * 0x100000000 + lo;
  }

  /** Read a length-prefixed UTF-8 string (.NET BinaryWriter format) */
  readString() {
    const len = this.read7BitEncodedInt();
    const bytes = this.bytes.slice(this.pos, this.pos + len);
    this.pos += len;
    return new TextDecoder().decode(bytes);
  }

  /** Read a 7-bit encoded integer (variable-length, .NET format) */
  read7BitEncodedInt() {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = this.readByte();
      result |= (b & 0x7F) << shift;
      shift += 7;
    } while (b & 0x80);
    return result;
  }

  get remaining() { return this.bytes.length - this.pos; }
  get eof() { return this.pos >= this.bytes.length; }
}

// .NET primitive type codes
const PrimitiveType = {
  Boolean: 1, Byte: 2, Char: 3, Decimal: 5,
  Double: 6, Int16: 7, Int32: 8, Int64: 9,
  SByte: 10, Single: 11, TimeSpan: 12,
  DateTime: 13, UInt16: 14, UInt32: 15, UInt64: 16,
  Null: 17, String: 18,
};

// BinaryType codes
const BinaryType = {
  Primitive: 0, String: 1, Object: 2,
  SystemClass: 3, Class: 4, ObjectArray: 5,
  StringArray: 6, PrimitiveArray: 7,
};

/**
 * Deserialize a .NET BinaryFormatter stream into a JS object.
 * @param {ArrayBuffer} buffer
 * @returns {any}
 */
export function deserializeDotNet(buffer) {
  const reader = new BinaryReader(buffer);

  /** @type {Map<number, any>} id -> object */
  const objects = new Map();
  /** @type {Map<number, any>} id -> class info */
  const classInfos = new Map();
  /** @type {Map<number, string>} id -> library name */
  const libraries = new Map();

  let rootObject = null;

  while (!reader.eof && reader.remaining > 0) {
    const recordType = reader.readByte();

    switch (recordType) {
      case 0: { // SerializedStreamHeader
        const rootId = reader.readInt32();
        const headerId = reader.readInt32();
        const majorVersion = reader.readInt32();
        const minorVersion = reader.readInt32();
        break;
      }

      case 5: // ClassWithMembersAndTypes
      case 4: { // SystemClassWithMembersAndTypes
        const objectId = reader.readInt32();
        const className = reader.readString();
        const memberCount = reader.readInt32();
        const memberNames = [];
        for (let i = 0; i < memberCount; i++) {
          memberNames.push(reader.readString());
        }
        const memberTypes = [];
        for (let i = 0; i < memberCount; i++) {
          memberTypes.push(reader.readByte());
        }
        // Additional type info per member
        const additionalInfo = [];
        for (let i = 0; i < memberCount; i++) {
          additionalInfo.push(readAdditionalTypeInfo(reader, memberTypes[i]));
        }

        let libraryId = 0;
        if (recordType === 5) {
          libraryId = reader.readInt32();
        }

        const classInfo = { objectId, className, memberNames, memberTypes, additionalInfo, libraryId };
        classInfos.set(objectId, classInfo);

        // Read member values
        const obj = readMemberValues(reader, classInfo, objects, classInfos, libraries);
        obj.__className = className;
        objects.set(objectId, obj);
        if (!rootObject) rootObject = obj;
        break;
      }

      case 1: { // ClassWithId
        const objectId = reader.readInt32();
        const metadataId = reader.readInt32();
        const classInfo = classInfos.get(metadataId);
        if (!classInfo) {
          console.warn(`[Deserializer] ClassWithId references unknown metadata ${metadataId}`);
          break;
        }
        const obj = readMemberValues(reader, classInfo, objects, classInfos, libraries);
        obj.__className = classInfo.className;
        objects.set(objectId, obj);
        break;
      }

      case 6: { // BinaryObjectString
        const objectId = reader.readInt32();
        const value = reader.readString();
        objects.set(objectId, value);
        break;
      }

      case 9: { // MemberReference
        const idRef = reader.readInt32();
        // Handled inline during member reading
        break;
      }

      case 10: { // ObjectNull
        break;
      }

      case 12: { // BinaryLibrary
        const libraryId = reader.readInt32();
        const libraryName = reader.readString();
        libraries.set(libraryId, libraryName);
        break;
      }

      case 13: { // ObjectNullMultiple256
        const count = reader.readByte();
        break;
      }

      case 14: { // ObjectNullMultiple
        const count = reader.readInt32();
        break;
      }

      case 15: { // ArraySinglePrimitive
        const objectId = reader.readInt32();
        const length = reader.readInt32();
        const primitiveType = reader.readByte();
        const arr = [];
        for (let i = 0; i < length; i++) {
          arr.push(readPrimitive(reader, primitiveType));
        }
        objects.set(objectId, arr);
        break;
      }

      case 16: { // ArraySingleObject
        const objectId = reader.readInt32();
        const length = reader.readInt32();
        const arr = [];
        for (let i = 0; i < length; i++) {
          arr.push(readNextRecord(reader, objects, classInfos, libraries));
        }
        objects.set(objectId, arr);
        break;
      }

      case 17: { // ArraySingleString
        const objectId = reader.readInt32();
        const length = reader.readInt32();
        const arr = [];
        for (let i = 0; i < length; i++) {
          arr.push(readNextRecord(reader, objects, classInfos, libraries));
        }
        objects.set(objectId, arr);
        break;
      }

      case 7: { // BinaryArray
        const objectId = reader.readInt32();
        const arrayType = reader.readByte();
        const rank = reader.readInt32();
        const lengths = [];
        for (let i = 0; i < rank; i++) lengths.push(reader.readInt32());
        // Skip lower bounds for offset arrays
        if (arrayType === 3 || arrayType === 4 || arrayType === 5) {
          for (let i = 0; i < rank; i++) reader.readInt32();
        }
        const elementType = reader.readByte();
        const additionalInfo = readAdditionalTypeInfo(reader, elementType);
        const totalLength = lengths.reduce((a, b) => a * b, 1);
        const arr = [];
        for (let i = 0; i < totalLength; i++) {
          if (elementType === BinaryType.Primitive) {
            arr.push(readPrimitive(reader, additionalInfo));
          } else {
            arr.push(readNextRecord(reader, objects, classInfos, libraries));
          }
        }
        objects.set(objectId, arr);
        break;
      }

      case 11: { // MessageEnd
        break;
      }

      default: {
        console.warn(`[Deserializer] Unknown record type ${recordType} at offset ${reader.pos - 1}`);
        // Try to recover by returning what we have
        return resolveReferences(rootObject, objects);
      }
    }
  }

  return resolveReferences(rootObject, objects);
}

/**
 * @param {BinaryReader} reader
 * @param {number} binaryType
 */
function readAdditionalTypeInfo(reader, binaryType) {
  switch (binaryType) {
    case BinaryType.Primitive:
    case BinaryType.PrimitiveArray:
      return reader.readByte(); // PrimitiveType enum
    case BinaryType.SystemClass:
      return reader.readString(); // class name
    case BinaryType.Class:
      return { className: reader.readString(), libraryId: reader.readInt32() };
    default:
      return null;
  }
}

/**
 * @param {BinaryReader} reader
 * @param {number} primitiveType
 */
function readPrimitive(reader, primitiveType) {
  switch (primitiveType) {
    case PrimitiveType.Boolean: return reader.readBoolean();
    case PrimitiveType.Byte: return reader.readByte();
    case PrimitiveType.Char: return String.fromCharCode(reader.readByte());
    case PrimitiveType.Double: return reader.readDouble();
    case PrimitiveType.Int16: return reader.readInt16();
    case PrimitiveType.Int32: return reader.readInt32();
    case PrimitiveType.Int64: return reader.readInt64();
    case PrimitiveType.SByte: return reader.readByte();
    case PrimitiveType.Single: return reader.readFloat();
    case PrimitiveType.UInt16: return reader.readInt16();
    case PrimitiveType.UInt32: return reader.readUInt32();
    case PrimitiveType.UInt64: return reader.readInt64();
    case PrimitiveType.String: return reader.readString();
    case PrimitiveType.TimeSpan: return reader.readInt64();
    case PrimitiveType.DateTime: return reader.readInt64();
    default:
      console.warn(`[Deserializer] Unknown primitive type ${primitiveType}`);
      return null;
  }
}

/**
 * Read a member value based on its BinaryType.
 */
function readMemberValue(reader, binaryType, additionalInfo, objects, classInfos, libraries) {
  switch (binaryType) {
    case BinaryType.Primitive:
      return readPrimitive(reader, additionalInfo);
    case BinaryType.String:
    case BinaryType.Object:
    case BinaryType.SystemClass:
    case BinaryType.Class:
    case BinaryType.ObjectArray:
    case BinaryType.StringArray:
    case BinaryType.PrimitiveArray:
      return readNextRecord(reader, objects, classInfos, libraries);
    default:
      return null;
  }
}

/**
 * Read the next record inline (for member values that are nested records).
 */
function readNextRecord(reader, objects, classInfos, libraries) {
  if (reader.eof) return null;
  const recordType = reader.readByte();

  switch (recordType) {
    case 5:
    case 4: {
      const objectId = reader.readInt32();
      const className = reader.readString();
      const memberCount = reader.readInt32();
      const memberNames = [];
      for (let i = 0; i < memberCount; i++) memberNames.push(reader.readString());
      const memberTypes = [];
      for (let i = 0; i < memberCount; i++) memberTypes.push(reader.readByte());
      const additionalInfoArr = [];
      for (let i = 0; i < memberCount; i++) additionalInfoArr.push(readAdditionalTypeInfo(reader, memberTypes[i]));
      let libraryId = 0;
      if (recordType === 5) libraryId = reader.readInt32();
      const classInfo = { objectId, className, memberNames, memberTypes, additionalInfo: additionalInfoArr, libraryId };
      classInfos.set(objectId, classInfo);
      const obj = readMemberValues(reader, classInfo, objects, classInfos, libraries);
      obj.__className = className;
      objects.set(objectId, obj);
      return obj;
    }
    case 1: {
      const objectId = reader.readInt32();
      const metadataId = reader.readInt32();
      const classInfo = classInfos.get(metadataId);
      if (!classInfo) return null;
      const obj = readMemberValues(reader, classInfo, objects, classInfos, libraries);
      obj.__className = classInfo.className;
      objects.set(objectId, obj);
      return obj;
    }
    case 6: {
      const objectId = reader.readInt32();
      const value = reader.readString();
      objects.set(objectId, value);
      return value;
    }
    case 9: {
      const idRef = reader.readInt32();
      return { __ref: idRef };
    }
    case 10: return null;
    case 13: { reader.readByte(); return null; }
    case 14: { reader.readInt32(); return null; }
    case 8: {
      const primitiveType = reader.readByte();
      return readPrimitive(reader, primitiveType);
    }
    case 15: {
      const objectId = reader.readInt32();
      const length = reader.readInt32();
      const primitiveType = reader.readByte();
      const arr = [];
      for (let i = 0; i < length; i++) arr.push(readPrimitive(reader, primitiveType));
      objects.set(objectId, arr);
      return arr;
    }
    case 12: {
      const libraryId = reader.readInt32();
      const libraryName = reader.readString();
      libraries.set(libraryId, libraryName);
      // After a library record, read the actual record that follows
      return readNextRecord(reader, objects, classInfos, libraries);
    }
    case 11: return null;
    default:
      console.warn(`[Deserializer] Unexpected inline record type ${recordType} at ${reader.pos - 1}`);
      return null;
  }
}

/**
 * Read all member values for a class.
 */
function readMemberValues(reader, classInfo, objects, classInfos, libraries) {
  const obj = {};
  for (let i = 0; i < classInfo.memberNames.length; i++) {
    const name = classInfo.memberNames[i];
    const binaryType = classInfo.memberTypes[i];
    const additionalInfo = classInfo.additionalInfo[i];
    try {
      obj[name] = readMemberValue(reader, binaryType, additionalInfo, objects, classInfos, libraries);
    } catch (e) {
      console.warn(`[Deserializer] Error reading member ${name} of ${classInfo.className}:`, e.message);
      obj[name] = null;
    }
  }
  return obj;
}

/**
 * Resolve __ref references in the deserialized object tree.
 */
function resolveReferences(obj, objects, seen = new Set()) {
  if (obj === null || obj === undefined || typeof obj !== "object") return obj;
  if (seen.has(obj)) return obj; // avoid circular references
  seen.add(obj);

  if (obj.__ref !== undefined) {
    const resolved = objects.get(obj.__ref);
    return resolved !== undefined ? resolveReferences(resolved, objects, seen) : null;
  }

  if (Array.isArray(obj)) {
    return obj.map(item => resolveReferences(item, objects, seen));
  }

  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === "__className") { result[key] = value; continue; }
    result[key] = resolveReferences(value, objects, seen);
  }
  return result;
}

/**
 * Check if an ArrayBuffer contains .NET BinaryFormatter data.
 * @param {ArrayBuffer} buffer
 * @returns {boolean}
 */
export function isDotNetBinary(buffer) {
  if (buffer.byteLength < 17) return false;
  const bytes = new Uint8Array(buffer);
  // BinaryFormatter header: 00 01 00 00 00 FF FF FF FF 01 00 00 00 00 00 00 00
  return bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 &&
         bytes[3] === 0x00 && bytes[4] === 0x00 && bytes[5] === 0xFF &&
         bytes[6] === 0xFF && bytes[7] === 0xFF && bytes[8] === 0xFF;
}

/**
 * Convert a deserialized .NET TTS save to the modern JSON save format.
 * @param {any} dotNetObj - Deserialized .NET object
 * @returns {object} TTS JSON save format
 */
export function convertToTTSSave(dotNetObj) {
  // The root object is typically a List<PhysicsState> or similar
  // We need to map .NET class fields to TTS JSON format
  const save = {
    SaveName: "",
    ObjectStates: [],
    LuaScript: "",
    LuaScriptState: "",
  };

  try {
    // The root is usually a List<PhysicsState> with _items array
    const items = dotNetObj._items || dotNetObj;
    if (Array.isArray(items)) {
      // Old TTS format: first item is the "table" object that holds the global
      // CustomList (image URLs). Other objects reference these by index via StringList.
      // Collect the global custom asset list from the first item.
      /** @type {string[]} */
      let globalCustomUrls = [];
      const firstItem = items.find(i => i && typeof i === "object");
      if (firstItem) {
        const cl = firstItem.CustomList?._items || firstItem.CustomList;
        if (Array.isArray(cl)) {
          globalCustomUrls = cl.filter(s => typeof s === "string");
          console.log(`[Deserializer] Global CustomList: ${globalCustomUrls.length} URLs`);
        }
      }

      for (const item of items) {
        if (item && typeof item === "object") {
          const objState = convertObjectState(item, globalCustomUrls);
          if (objState) save.ObjectStates.push(objState);
        }
      }
    } else if (dotNetObj.ObjectStates) {
      return dotNetObj;
    }
  } catch (e) {
    console.error("[Deserializer] Error converting to TTS format:", e);
  }

  return save;
}

/**
 * Convert a single deserialized .NET PhysicsState to TTS ObjectState format.
 */
function convertObjectState(item, globalCustomUrls = []) {
  if (!item) return null;

  // .NET PhysicsState fields:
  //   name     - object type string ("Deck Clone", "Card", "Custom_Board", etc.)
  //   idint    - unique ID
  //   posX/Y/Z, rotX/Y/Z - transform
  //   List     - List<PhysicsState> of contained objects (for decks/bags)
  //   StringList - List<string> with custom content strings
  //   CustomList - List<CustomObject> with image URLs, mesh URLs, etc.
  //   Num      - numeric value
  //   Note     - description/notes

  // Resolve the object type name — .NET uses names like "Deck(Clone)", "Card(Clone)"
  let typeName = item.Name || item.name || "";
  typeName = typeName.replace(/\(Clone\)$/i, "").replace(/ Clone$/i, "").trim();
  if (typeName === "DeckCustom" || typeName === "Deck_Custom") typeName = "Deck";
  if (typeName === "CardCustom" || typeName === "Card_Custom") typeName = "Card";

  const obj = {
    Name: typeName || guessType(item),
    GUID: item.GUID || item.guid || (item.idint != null && item.idint >= 0 ? String(item.idint) : generateSimpleGUID()),
    Nickname: item.Nickname || item.nickname || "",
    Description: item.Description || item.description || "",
    Transform: {
      posX: item.posX ?? 0,
      posY: item.posY ?? 1,
      posZ: item.posZ ?? 0,
      rotX: item.rotX ?? 0,
      rotY: item.rotY ?? 0,
      rotZ: item.rotZ ?? 0,
      scaleX: item.scaleX ?? item.Scale?.x ?? 1,
      scaleY: item.scaleY ?? item.Scale?.y ?? 1,
      scaleZ: item.scaleZ ?? item.Scale?.z ?? 1,
    },
    Locked: item.Locked || item.locked || false,
    LuaScript: item.LuaScript || "",
    LuaScriptState: item.LuaScriptState || "",
  };

  // Handle contained objects from .NET List field
  const listItems = item.List?._items || item.List;
  if (Array.isArray(listItems)) {
    const contained = listItems.filter(Boolean).map(c => convertObjectState(c, globalCustomUrls)).filter(Boolean);
    if (contained.length > 0) {
      obj.ContainedObjects = contained;
    }
  }
  if (item.ContainedObjects && Array.isArray(item.ContainedObjects)) {
    obj.ContainedObjects = item.ContainedObjects.map(c => convertObjectState(c, globalCustomUrls)).filter(Boolean);
  }

  // Handle StringList — in old TTS format this contains indices into globalCustomUrls,
  // or direct URL strings for some object types.
  const stringItems = item.StringList?._items || item.StringList;
  const resolvedStrings = [];
  if (Array.isArray(stringItems)) {
    for (const s of stringItems) {
      if (s == null) continue;
      const str = String(s);
      if (str.startsWith("http")) {
        resolvedStrings.push(str);
      } else {
        // Try as index into globalCustomUrls
        const idx = parseInt(str, 10);
        if (!isNaN(idx) && idx >= 0 && idx < globalCustomUrls.length) {
          resolvedStrings.push(globalCustomUrls[idx]);
        } else if (str.length > 0) {
          resolvedStrings.push(str);
        }
      }
    }
  }

  // Handle CustomList on this item (may contain URLs directly)
  const customItems = item.CustomList?._items || item.CustomList;
  if (Array.isArray(customItems)) {
    for (const ci of customItems) {
      if (typeof ci === "string" && ci.startsWith("http")) {
        resolvedStrings.push(ci);
      } else if (ci && typeof ci === "object") {
        const imageUrl = ci.ImageURL || ci.imageURL || ci.Image || ci.image;
        if (imageUrl) resolvedStrings.push(imageUrl);
        const imageUrl2 = ci.ImageSecondaryURL || ci.imageSecondaryURL;
        if (imageUrl2) resolvedStrings.push(imageUrl2);
      }
    }
  }

  // Apply resolved URLs based on object type.
  // In old TTS binary format for decks with 2 URLs:
  //   URL[0] = card back (single image, e.g. logo)
  //   URL[1] = card face sheet (grid of card faces)
  // This is opposite to the modern CustomDeck convention where FaceURL is the sheet.
  if (typeName === "Deck" || typeName === "DeckCustom") {
    if (resolvedStrings.length >= 2) {
      // TTS default card sheet is 10 cols x 7 rows (max 70 cards)
      obj.CustomDeck = { "1": {
        FaceURL: resolvedStrings[1],   // sheet with all card faces
        BackURL: resolvedStrings[0],   // single card back image
        NumWidth: 10, NumHeight: 7, BackIsHidden: true,
      }};
      if (obj.ContainedObjects) {
        for (let i = 0; i < obj.ContainedObjects.length; i++) {
          obj.ContainedObjects[i].CustomDeck = obj.CustomDeck;
          obj.ContainedObjects[i].CardID = 100 + i;
        }
        obj.DeckIDs = obj.ContainedObjects.map(c => c.CardID);
      }
    } else if (resolvedStrings.length === 1) {
      obj.CustomDeck = { "1": {
        FaceURL: resolvedStrings[0], BackURL: resolvedStrings[0],
        NumWidth: 1, NumHeight: 1, BackIsHidden: true,
      }};
    }
  } else if (typeName === "Card") {
    if (resolvedStrings.length >= 2) {
      obj.CustomDeck = { "1": {
        FaceURL: resolvedStrings[1],
        BackURL: resolvedStrings[0],
        NumWidth: 1, NumHeight: 1, BackIsHidden: true,
      }};
      obj.CardID = 100;
    } else if (resolvedStrings.length === 1) {
      obj.CustomDeck = { "1": {
        FaceURL: resolvedStrings[0], BackURL: resolvedStrings[0],
        NumWidth: 1, NumHeight: 1, BackIsHidden: true,
      }};
      obj.CardID = 100;
    }
  } else if (typeName === "Custom_Board" || typeName === "Custom_Tile" || typeName === "Custom_Token") {
    if (resolvedStrings.length >= 1) {
      obj.CustomImage = {
        ImageURL: resolvedStrings[0],
        ImageSecondaryURL: resolvedStrings.length >= 2 ? resolvedStrings[1] : "",
      };
    }
  } else if (resolvedStrings.length >= 1) {
    // Generic: use first URL as image
    obj.CustomImage = { ImageURL: resolvedStrings[0], ImageSecondaryURL: "" };
  }

  // Check Note field for additional URLs (some objects store URLs there)
  const note = item.Note;
  if (typeof note === "string" && note.startsWith("http") && !obj.CustomImage) {
    obj.CustomImage = { ImageURL: note, ImageSecondaryURL: "" };
  }

  // Handle modern format fields
  if (item.CustomDeck) obj.CustomDeck = item.CustomDeck;
  if (item.CustomImage) obj.CustomImage = item.CustomImage;
  if (item.CustomMesh) obj.CustomMesh = item.CustomMesh;
  if (item.CardID !== undefined) obj.CardID = item.CardID;
  if (item.DeckIDs) obj.DeckIDs = item.DeckIDs;

  return obj;
}

/**
 * Guess a card sheet grid layout from the number of cards.
 * TTS card sheets arrange cards in a grid. We pick dimensions that
 * produce a roughly card-shaped aspect ratio per cell.
 * @param {number} numCards
 * @returns {{cols: number, rows: number}}
 */
function guessCardGrid(numCards) {
  if (numCards <= 1) return { cols: 1, rows: 1 };
  // Try to find a grid where cols >= rows and cols*rows >= numCards
  // Prefer wider grids (more cols than rows) for landscape sheets
  let bestCols = numCards, bestRows = 1;
  let bestWaste = numCards;
  for (let cols = 1; cols <= Math.min(numCards, 10); cols++) {
    const rows = Math.ceil(numCards / cols);
    const waste = cols * rows - numCards;
    // Prefer grids closer to square with slight col bias
    if (waste < bestWaste || (waste === bestWaste && Math.abs(cols - rows) < Math.abs(bestCols - bestRows))) {
      bestCols = cols;
      bestRows = rows;
      bestWaste = waste;
    }
  }
  return { cols: bestCols, rows: bestRows };
}

function guessType(item) {
  if (item.__className) {
    const cn = item.__className.toLowerCase();
    if (cn.includes("deck")) return "Deck";
    if (cn.includes("card")) return "Card";
    if (cn.includes("die") || cn.includes("dice")) return "Die_6";
    if (cn.includes("bag")) return "Bag";
    if (cn.includes("chip")) return "Chip_100";
    if (cn.includes("figurine")) return "Figurine_Custom";
  }
  return "Custom_Model";
}

function generateSimpleGUID() {
  return Math.random().toString(16).substring(2, 8);
}
