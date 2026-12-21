"""Python port of src/sim.js (stdlib only). Reads the shared src/config.json.

Keep this in step with src/sim.js; both test suites check the same golden scenario.
"""
import json
import math
from pathlib import Path

CONFIG_PATH = Path(__file__).resolve().parent.parent / "src" / "config.json"


def load_config():
    return json.loads(CONFIG_PATH.read_text())


def clamp(v, lo, hi):
    return min(hi, max(lo, v))


def derive(cfg):
    """Derived tank/liquid constants (recomputed on each call; cheap enough, cached by caller)."""
    g, L = cfg["physics"]["gravity"], cfg["physics"]["stickLength"]
    t = cfg["tank"]
    w, H = t["width"], t["height"]
    hl = t["fill"] * H
    m_liquid = t["liquidDensity"] * w * hl * t["depth"]
    k = math.pi * hl / w
    ratio = min(1.0, (8 / math.pi ** 3) * (w / hl) * math.tanh(k)) if hl > 0 else 0.0
    m1 = m_liquid * ratio
    m_rigid_liquid = m_liquid - m1
    omega1 = math.sqrt((math.pi * g / w) * math.tanh(k))
    m0 = t["tankMass"] + m_rigid_liquid
    y_rigid = (t["tankMass"] * H / 2 + m_rigid_liquid * hl / 2) / m0 if m0 > 0 else 0.0
    I0 = t["tankMass"] * (w * w + H * H) / 12 + m_rigid_liquid * (w * w + hl * hl) / 12
    L0 = L + y_rigid
    u = L + hl / 2
    return {
        "hl": hl, "m_liquid": m_liquid, "m0": m0, "m1": m1, "ratio": ratio,
        "omega1": omega1, "I0": I0, "L0": L0, "u": u,
        "ks": m1 * omega1 ** 2,
        "cs": 2 * t["dampingRatio"] * m1 * omega1,
        "s_max": t["sloshLimit"] * w,
        "c_theta": cfg["physics"]["angularDamping"] * (m0 * L0 * L0 + I0 + m1 * u * u),
        "r_wind": L + H / 2,
        "wind_area": H * t["depth"],
    }


# ---- Wind: identical seeded generator (mulberry32) and gust schedule as src/sim.js ----
_M32 = 0xFFFFFFFF


def _imul(a, b):
    return (a * b) & _M32


def next_random(w):
    w["rng"] = (w["rng"] + 0x6D2B79F5) & _M32
    a = w["rng"]
    t = _imul(a ^ (a >> 15), 1 | a)
    t = ((t + _imul(t ^ (t >> 7), 61 | t)) & _M32) ^ t
    return ((t ^ (t >> 14)) & _M32) / 4294967296


def _between(w, lo, hi):
    return lo + next_random(w) * (hi - lo)


def create_wind(cfg, seed):
    w = {"enabled": cfg["wind"]["enabled"], "rng": seed & _M32,
         "speed": 0.0, "gust": None, "next": 0.0}
    w["next"] = _between(w, cfg["wind"]["gapMin"], cfg["wind"]["gapMax"])
    return w


def trigger_gust(s, cfg, direction=None):
    """Start a gust now. direction: +1 (blowing right), -1 (left) or None for random."""
    w, c = s["wind"], cfg["wind"]
    random_dir = -1 if next_random(w) < 0.5 else 1  # always draw, keeps the sequence stable
    peak = _between(w, c["peakMin"], c["peakMax"])
    dur = _between(w, c["durMin"], c["durMax"])
    w["gust"] = {"start": s["t"], "dur": dur, "peak": peak, "dir": direction or random_dir}


def set_wind_enabled(s, cfg, on):
    w = s["wind"]
    w["enabled"] = on
    if not on:
        w["gust"], w["speed"] = None, 0.0
    elif w["next"] < s["t"]:
        w["next"] = s["t"] + _between(w, cfg["wind"]["gapMin"], cfg["wind"]["gapMax"])


def update_wind(s, cfg):
    w = s["wind"]
    if not w["enabled"]:
        w["speed"] = 0.0
        return
    if w["gust"] is None and s["t"] >= w["next"]:
        trigger_gust(s, cfg)
    g = w["gust"]
    if g is not None:
        tau = s["t"] - g["start"]
        if tau >= g["dur"]:
            w["gust"], w["speed"] = None, 0.0
            w["next"] = s["t"] + _between(w, cfg["wind"]["gapMin"], cfg["wind"]["gapMax"])
        else:
            w["speed"] = g["dir"] * g["peak"] * math.sin(math.pi * tau / g["dur"]) ** 2
    else:
        w["speed"] = 0.0


def wind_force(speed, cfg, d=None):
    d = d or derive(cfg)
    return 0.5 * cfg["wind"]["airDensity"] * cfg["wind"]["dragCoeff"] * d["wind_area"] * speed * abs(speed)


def create_state(cfg, wind_seed=None):
    return {"t": 0.0, "x": 0.0, "v": 0.0, "theta": cfg["start"]["angle"],
            "omega": 0.0, "s": 0.0, "sd": 0.0, "fallen": False, "wind": create_wind(cfg, cfg["wind"]["seed"] if wind_seed is None else wind_seed)}


def weight_position(s, cfg):
    r = cfg["physics"]["stickLength"] + cfg["tank"]["height"] / 2
    return s["x"] + r * math.sin(s["theta"]), r * math.cos(s["theta"])


def auto_control(s, cfg):
    k = cfg["controller"]
    return k["kTheta"] * s["theta"] + k["kOmega"] * s["omega"] + k["kX"] * s["x"] + k["kV"] * s["v"]


def energy(s, cfg, d=None):
    d = d or derive(cfg)
    g = cfg["physics"]["gravity"]
    th, w, sl, sd, v = s["theta"], s["omega"], s["s"], s["sd"], s["v"]
    c, sn = math.cos(th), math.sin(th)
    T = (0.5 * d["m0"] * (v * v + 2 * v * d["L0"] * w * c + d["L0"] ** 2 * w * w)
         + 0.5 * d["I0"] * w * w
         + 0.5 * d["m1"] * (v * v + 2 * v * ((d["u"] * w + sd) * c - sl * w * sn)
                            + (d["u"] * w + sd) ** 2 + sl * sl * w * w))
    V = g * (d["m0"] * d["L0"] * c + d["m1"] * (d["u"] * c - sl * sn)) + 0.5 * d["ks"] * sl * sl
    return T + V


def step(s, accel_cmd, cfg, d=None):
    if s["fallen"]:
        return s
    d = d or derive(cfg)
    p = cfg["physics"]
    dt = p["dt"]
    a = clamp(accel_cmd, -p["maxBaseAccel"], p["maxBaseAccel"])

    v_before = s["v"]
    s["v"] = clamp(v_before + a * dt, -p["maxBaseSpeed"], p["maxBaseSpeed"])
    a_actual = (s["v"] - v_before) / dt
    s["x"] += s["v"] * dt
    if abs(s["x"]) > p["trackHalfWidth"]:
        s["x"] = clamp(s["x"], -p["trackHalfWidth"], p["trackHalfWidth"])
        s["v"] = 0.0
        a_actual = 0.0

    update_wind(s, cfg)
    wind_n = wind_force(s["wind"]["speed"], cfg, d)

    g = p["gravity"]
    th, w, sl, sd = s["theta"], s["omega"], s["s"], s["sd"]
    c, sn = math.cos(th), math.sin(th)
    K0 = d["m0"] * d["L0"] + d["m1"] * d["u"]
    M11 = d["m0"] * d["L0"] ** 2 + d["I0"] + d["m1"] * (d["u"] ** 2 + sl * sl)
    rhs1 = (-d["c_theta"] * w - 2 * d["m1"] * sl * sd * w
            - a_actual * (K0 * c - d["m1"] * sl * sn)
            + g * (K0 * sn + d["m1"] * sl * c)
            + wind_n * d["r_wind"] * c)
    sdd = 0.0
    if d["m1"] > 1e-9:
        M12, M22 = d["m1"] * d["u"], d["m1"]
        rhs2 = (-a_actual * d["m1"] * c + d["m1"] * sl * w * w + g * d["m1"] * sn
                - d["ks"] * sl - d["cs"] * sd)
        det = M11 * M22 - M12 * M12
        alpha = (rhs1 * M22 - M12 * rhs2) / det
        sdd = (M11 * rhs2 - M12 * rhs1) / det
    else:
        alpha = rhs1 / M11

    s["omega"] += alpha * dt
    s["theta"] += s["omega"] * dt
    s["sd"] += sdd * dt
    s["s"] += s["sd"] * dt
    if abs(s["s"]) > d["s_max"]:
        sign = math.copysign(1.0, s["s"])
        s["s"] = sign * d["s_max"]
        if s["sd"] * sign > 0:
            s["sd"] = -cfg["tank"]["wallRestitution"] * s["sd"]

    s["t"] += dt
    if abs(s["theta"]) > p["fallAngle"]:
        s["fallen"] = True
        # The sim is frozen from here on: end the gust so the UI doesn't keep showing wind.
        s["wind"]["gust"], s["wind"]["speed"] = None, 0.0
    return s


def push(s, delta_omega):
    s["omega"] += delta_omega


def simulate(cfg, seconds, control=auto_control, push_at=None):
    """Run a scenario; returns (final_state, rows) with rows of (t, x, theta, omega, s)."""
    d = derive(cfg)
    s = create_state(cfg)
    rows = []
    n = round(seconds / cfg["physics"]["dt"])
    push_step = None if push_at is None else round(push_at / cfg["physics"]["dt"])
    for i in range(n):
        if i == push_step:
            push(s, cfg["disturbance"]["pushOmega"])
        step(s, control(s, cfg), cfg, d)
        rows.append((s["t"], s["x"], s["theta"], s["omega"], s["s"]))
    return s, rows
