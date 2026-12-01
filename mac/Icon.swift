import AppKit

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
func makeIcon(pixels: Int) -> Data {
  let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0,
    bitsPerPixel: 0)!
  let ctx = NSGraphicsContext(bitmapImageRep: bitmap)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = ctx
  ctx.cgContext.scaleBy(x: CGFloat(pixels) / 1024, y: CGFloat(pixels) / 1024)
  let shape = NSBezierPath(
    roundedRect: NSRect(x: 76, y: 76, width: 872, height: 872), xRadius: 196, yRadius: 196)
  NSGradient(colors: [
    NSColor(calibratedRed: 0.16, green: 0.25, blue: 0.39, alpha: 1),
    NSColor(calibratedRed: 0.055, green: 0.10, blue: 0.18, alpha: 1),
  ])!.draw(in: shape, angle: -80)
  let orange = NSColor(calibratedRed: 1, green: 0.45, blue: 0.30, alpha: 1)
  let cream = NSColor(calibratedRed: 1, green: 0.94, blue: 0.81, alpha: 1)
  func outline(x: Int, y: Int, color: NSColor) {
    let p = NSBezierPath(
      roundedRect: NSRect(x: x, y: y, width: 220, height: 220), xRadius: 58, yRadius: 58)
    p.lineWidth = 47
    color.setStroke()
    p.stroke()
  }
  let link = NSBezierPath()
  link.move(to: NSPoint(x: 396, y: 535))
  link.line(to: NSPoint(x: 396, y: 412))
  link.curve(
    to: NSPoint(x: 459, y: 349), controlPoint1: NSPoint(x: 396, y: 373),
    controlPoint2: NSPoint(x: 418, y: 349))
  link.line(to: NSPoint(x: 551, y: 349))
  link.lineWidth = 46
  orange.setStroke()
  link.stroke()
  outline(x: 282, y: 535, color: cream)
  outline(x: 528, y: 242, color: orange)
  NSGraphicsContext.restoreGraphicsState()
  return bitmap.representation(using: NSBitmapImageRep.FileType.png, properties: [:])!
}
for size in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let suffix = scale == 2 ? "@2x" : ""
    let path = directory.appendingPathComponent("icon_\(size)x\(size)\(suffix).png")
    try makeIcon(pixels: size * scale).write(to: path)
  }
}
