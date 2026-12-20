/**
 * 二进制 / 文本格式转换工具
 */

function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return new Uint8Array(data);
  if (data && data.buffer instanceof ArrayBuffer) {
    return new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength);
  }
  throw new Error('不支持的数据类型，请传入 ArrayBuffer / Uint8Array / 数字数组');
}

function bytesToHex(data, separator) {
  const bytes = toUint8Array(data);
  const sep = separator == null ? '' : separator;
  const parts = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    parts[i] = (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16).toUpperCase();
  }
  return parts.join(sep);
}

function hexToBytes(hex) {
  if (typeof hex !== 'string') throw new Error('HEX 必须是字符串');
  const clean = hex.replace(/0x/gi, '').replace(/[\s,;:_-]+/g, '');
  if (clean.length === 0) return new Uint8Array(0);
  if (clean.length % 2 !== 0) throw new Error('HEX 长度必须是偶数');
  if (!/^[0-9a-fA-F]+$/.test(clean)) throw new Error('HEX 中包含非法字符');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  return out;
}

function bytesToAscii(data) {
  const bytes = toUint8Array(data);
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    s += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
  }
  return s;
}

// 手动实现 UTF-8 编码（小程序环境不保证有 TextEncoder）
function stringToBytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

module.exports = {
  toUint8Array,
  bytesToHex,
  hexToBytes,
  bytesToAscii,
  stringToBytes
};
