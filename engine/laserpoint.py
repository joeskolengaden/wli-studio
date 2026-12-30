"""What a laser point may contain. Shared by the .ild writer and the DAC stream. Pure stdlib."""
import math

DARK = (0.0, 0.0, 0, 0, 0, True)


def clean_point(p):
    """A {x, y, r, g, b, blank} dict from outside -> (x, y, r, g, b, blank), safe to send.
    x/y are clamped to [-1, 1] and colours to 0..255. Anything unreadable switches the beam
    off: it must never turn into a lit point at full deflection."""
    try:
        x, y = float(p["x"]), float(p["y"])
        if not (math.isfinite(x) and math.isfinite(y)):
            return DARK
        rgb = (0, 0, 0) if p.get("blank") else tuple(max(0, min(255, int(p.get(k, 255)))) for k in "rgb")
    except (TypeError, ValueError, KeyError, OverflowError, AttributeError):
        return DARK
    return (max(-1.0, min(1.0, x)), max(-1.0, min(1.0, y))) + rgb + (rgb == (0, 0, 0),)
