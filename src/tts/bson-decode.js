// @ts-check
/**
 * Minimal BSON decoder for TTS save files.
 * Supports the subset of BSON types used by Tabletop Simulator.
 *
 * BSON spec: https://bsonspec.org/spec.html
 * Types: 0x01=double, 0x02=string, 0x03=document, 0x04=array,
 *        0x05=binary, 0x08=boolean, 0x0A=null, 0x10=int32, 0x12=int64
 */

/**
 * Decode a BSON document from an ArrayBuffer.
 * @param {ArrayBuffer} buffer
 * @returns {any}
 */
export function decodeBSON(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const result = readDocument(view, bytes, 0);
  return result.value;
}

/**
 * Check if a buffer looks like BSON (starts with int32 size matching buffer length).
 * @param {ArrayBuffer} buffer
 * @returns {boolean}
 */
export function isBSON(buffer) {
  if (buffer.byteLength < 5) return false;
  const view = new DataView(buffer);
  const size = view.getInt32(0, true);
  // BSON doc size should match buffer and end with 0x00
  return size === buffer.byteLength && new Uint8Array(buffer)[size - 1] === 0x00;
}

/**
 * @param {DataView} view
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {{ value: any, bytesRead: number }}
 */
function readDocument(view, bytes, offset) {
  const docSize = view.getInt32(offset, true);
  const obj = {};
  let pos = offset + 4; // skip doc size

  while (pos < offset + docSize - 1) {
    const type = bytes[pos++];
    if (type === 0x00) break; // end of document

    // Read cstring key
    const keyStart = pos;
    while (bytes[pos] !== 0x00) pos++;
    const key = readCString(bytes, keyStart, pos);
    pos++; // skip null terminator

    const { value, bytesRead } = readElement(view, bytes, pos, type);
    obj[key] = value;
    pos += bytesRead;
  }

  return { value: obj, bytesRead: docSize };
}

/**
 * @param {DataView} view
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {{ value: any[], bytesRead: number }}
 */
function readArray(view, bytes, offset) {
  const docSize = view.getInt32(offset, true);
  const arr = [];
  let pos = offset + 4;

  while (pos < offset + docSize - 1) {
    const type = bytes[pos++];
    if (type === 0x00) break;

    // Skip the key (array indices as strings "0", "1", ...)
    while (bytes[pos] !== 0x00) pos++;
    pos++;

    const { value, bytesRead } = readElement(view, bytes, pos, type);
    arr.push(value);
    pos += bytesRead;
  }

  return { value: arr, bytesRead: docSize };
}

/**
 * @param {DataView} view
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {number} type
 * @returns {{ value: any, bytesRead: number }}
 */
function readElement(view, bytes, offset, type) {
  switch (type) {
    case 0x01: { // double (8 bytes)
      const value = view.getFloat64(offset, true);
      return { value, bytesRead: 8 };
    }
    case 0x02: { // string (int32 length + data + null)
      const strLen = view.getInt32(offset, true);
      const value = readUTF8(bytes, offset + 4, offset + 4 + strLen - 1);
      return { value, bytesRead: 4 + strLen };
    }
    case 0x03: { // embedded document
      const result = readDocument(view, bytes, offset);
      return result;
    }
    case 0x04: { // array
      const result = readArray(view, bytes, offset);
      return result;
    }
    case 0x05: { // binary
      const binLen = view.getInt32(offset, true);
      const subtype = bytes[offset + 4];
      const data = bytes.slice(offset + 5, offset + 5 + binLen);
      return { value: data, bytesRead: 5 + binLen };
    }
    case 0x07: { // ObjectId (12 bytes)
      const hex = Array.from(bytes.slice(offset, offset + 12))
        .map(b => b.toString(16).padStart(2, '0')).join('');
      return { value: hex, bytesRead: 12 };
    }
    case 0x08: { // boolean (1 byte)
      return { value: bytes[offset] !== 0x00, bytesRead: 1 };
    }
    case 0x09: { // UTC datetime (int64, milliseconds since epoch)
      const lo = view.getUint32(offset, true);
      const hi = view.getInt32(offset + 4, true);
      return { value: new Date(hi * 0x100000000 + lo), bytesRead: 8 };
    }
    case 0x0A: { // null
      return { value: null, bytesRead: 0 };
    }
    case 0x0B: { // regex (cstring pattern + cstring options)
      let pos = offset;
      while (bytes[pos] !== 0x00) pos++;
      const pattern = readCString(bytes, offset, pos);
      pos++;
      const optStart = pos;
      while (bytes[pos] !== 0x00) pos++;
      const options = readCString(bytes, optStart, pos);
      pos++;
      return { value: { $regex: pattern, $options: options }, bytesRead: pos - offset };
    }
    case 0x10: { // int32
      return { value: view.getInt32(offset, true), bytesRead: 4 };
    }
    case 0x11: { // timestamp (uint64)
      const lo = view.getUint32(offset, true);
      const hi = view.getUint32(offset + 4, true);
      return { value: { t: hi, i: lo }, bytesRead: 8 };
    }
    case 0x12: { // int64
      const lo = view.getUint32(offset, true);
      const hi = view.getInt32(offset + 4, true);
      const value = hi * 0x100000000 + lo;
      return { value, bytesRead: 8 };
    }
    case 0xFF: // min key
    case 0x7F: // max key
      return { value: null, bytesRead: 0 };
    default:
      console.warn(`[BSON] Unknown type 0x${type.toString(16)} at offset ${offset}`);
      return { value: null, bytesRead: 0 };
  }
}

/**
 * Read a null-terminated C string.
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 */
function readCString(bytes, start, end) {
  return new TextDecoder().decode(bytes.slice(start, end));
}

/**
 * Read a UTF-8 string.
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 */
function readUTF8(bytes, start, end) {
  return new TextDecoder().decode(bytes.slice(start, end));
}
