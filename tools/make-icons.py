# Draws the extension's shield icons (original artwork) without dependencies.
import struct, zlib, math, sys, os
out = sys.argv[1]

def png(path, w, h, px):
    raw = b''.join(b'\x00' + bytes(px[y*w*4:(y+1)*w*4]) for y in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    open(path, 'wb').write(data)

def inside_shield(x, y):
    # unit coords: shield with flat top, curved sides meeting at the bottom point
    if y < 0.08 or y > 0.95: return False
    if y < 0.55:
        half = 0.40
    else:
        t = (y - 0.55) / 0.40
        half = 0.40 * math.cos(t * math.pi / 2)
    return abs(x - 0.5) <= half

def inside_check(x, y):
    # check mark stroke
    def seg(ax, ay, bx, by, r):
        dx, dy = bx-ax, by-ay
        t = max(0, min(1, ((x-ax)*dx + (y-ay)*dy) / (dx*dx + dy*dy)))
        return math.hypot(x-(ax+t*dx), y-(ay+t*dy)) <= r
    return seg(0.32, 0.50, 0.46, 0.64, 0.055) or seg(0.46, 0.64, 0.70, 0.36, 0.055)

def draw(size, color):
    ss = 4
    px = []
    for y in range(size):
        for x in range(size):
            cov = chk = 0
            for sy in range(ss):
                for sx in range(ss):
                    ux, uy = (x + (sx+.5)/ss)/size, (y + (sy+.5)/ss)/size
                    if inside_shield(ux, uy):
                        cov += 1
                        if inside_check(ux, uy): chk += 1
            a = cov / (ss*ss)
            if a == 0: px += [0, 0, 0, 0]; continue
            f = chk / cov
            r, g, b = [round(c*(1-f) + 255*f) for c in color]
            px += [r, g, b, round(a*255)]
    return px

for name, color in (('on', (251, 84, 43)), ('off', (134, 142, 150))):
    for s in (16, 32, 48, 128):
        png(os.path.join(out, f'{name}-{s}.png'), s, s, draw(s, color))
print('icons written')
