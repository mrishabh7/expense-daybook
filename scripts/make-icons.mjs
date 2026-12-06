import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = path.join(root, "icons")
fs.mkdirSync(dir, { recursive: true })

function chunk(type, data) {
  const name = Buffer.from(type)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([name, data])) >>> 0)
  return Buffer.concat([length, name, data, crc])
}

function encodePng(size, shader) {
  const sample = 4
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let j = 0; j < sample; j += 1) {
        for (let i = 0; i < sample; i += 1) {
          const px = shader((x + (i + 0.5) / sample) / size, (y + (j + 0.5) / sample) / size)
          r += px[0]
          g += px[1]
          b += px[2]
          a += px[3]
        }
      }
      const n = sample * sample
      const offset = row + 1 + x * 4
      raw[offset] = Math.round(r / n)
      raw[offset + 1] = Math.round(g / n)
      raw[offset + 2] = Math.round(b / n)
      raw[offset + 3] = Math.round(a / n)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const paper = [243, 236, 223, 255]
const ink = [36, 28, 21, 255]
const stamp = [156, 47, 42, 255]

function shade(u, v) {
  const dx = u - 0.5
  const dy = v - 0.43
  const dist = Math.hypot(dx, dy)
  if (dist < 0.2) {
    if (Math.abs(dy) < 0.028 && Math.abs(dx) < 0.1) return paper
    return stamp
  }
  const lines = [0.72, 0.8, 0.88]
  for (let i = 0; i < lines.length; i += 1) {
    const half = 0.28 - i * 0.045
    if (Math.abs(u - 0.5) < half && Math.abs(v - lines[i]) < 0.012) return ink
  }
  return paper
}

for (const size of [32, 180, 192, 512]) {
  fs.writeFileSync(path.join(dir, `icon-${size}.png`), encodePng(size, shade))
}
