import { createClient } from "@supabase/supabase-js";
import jsQR from "jsqr";

window.createSupabaseClient = createClient;

const maxQrBytes = 1024 * 1024;
const maxQrEdge = 1600;

function dimensions(bytes) {
  const view = new DataView(bytes.buffer);
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a && view.getUint32(12) === 0x49484452) {
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return [];
  let offset = 2;
  while (offset + 8 < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 7 >= bytes.length) break;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
    }
    offset += length;
  }
  return [];
}

function readTlv(payload) {
  const fields = new Map();
  let offset = 0;
  while (offset < payload.length) {
    const header = payload.slice(offset, offset + 4);
    if (!/^[0-9]{4}$/.test(header)) return null;
    const tag = header.slice(0, 2);
    const length = Number(header.slice(2));
    const end = offset + 4 + length;
    if (!length || end > payload.length || fields.has(tag)) return null;
    fields.set(tag, payload.slice(offset + 4, end));
    offset = end;
  }
  return fields;
}

function hasEmvChecksum(payload) {
  if (!/6304[0-9a-f]{4}$/i.test(payload)) return false;
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(payload.slice(0, -4))) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  return crc === Number.parseInt(payload.slice(-4), 16);
}

function classifyQr(payload) {
  const fields = payload.startsWith("000201") && hasEmvChecksum(payload) ? readTlv(payload) : null;
  if (!fields) return "QR readable. Check compatibility in your payment app.";

  if (fields.get("01") === "12" || fields.has("54")) {
    throw new Error("Use a reusable payment QR without a preset amount.");
  }
  const hasQrPhNetwork = Array.from(fields).some(([tag, data]) => Number(tag) >= 26 && Number(tag) <= 51 &&
    /^ph\.ppmi\.p2[mp]$/i.test(readTlv(data)?.get("00") || ""));
  if (hasQrPhNetwork && fields.get("53") === "608" && fields.get("58") === "PH") {
    return "QR Ph format detected. Check compatibility in your payment app.";
  }
  return "QR readable. Check compatibility in your payment app.";
}

async function inspectPaymentQr(file) {
  if (!["image/png", "image/jpeg"].includes(file.type) || !file.size || file.size > maxQrBytes) {
    throw new Error("Choose a PNG or JPEG image up to 1 MB.");
  }
  const [width, height] = dimensions(new Uint8Array(await file.arrayBuffer()));
  if (!(width > 0 && width <= maxQrEdge && height > 0 && height <= maxQrEdge)) {
    throw new Error("Choose a valid PNG or JPEG up to 1600 pixels per side.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = jsQR(pixels.data, pixels.width, pixels.height);
    if (!decoded?.binaryData.length) throw new Error("No readable QR code was found in the image.");
    const format = classifyQr(decoded.data);
    // Keep the original pixels and QR payload while excluding file metadata.
    const source = canvas.toDataURL("image/png");
    const encoded = source.slice(source.indexOf(",") + 1);
    const bytes = encoded.length * 3 / 4 - (encoded.match(/=+$/)?.[0].length ?? 0);
    if (bytes > maxQrBytes) {
      throw new Error("The processed QR exceeds 1 MB. Crop the image to the QR and try again.");
    }
    return { source, format };
  } finally {
    bitmap.close();
  }
}

window.inspectPaymentQr = inspectPaymentQr;
