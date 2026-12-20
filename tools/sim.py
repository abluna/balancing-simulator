"""Python port of src/sim.js (stdlib only). Reads the shared src/config.json."""
import json
import math
from pathlib import Path

CONFIG_PATH = Path(__file__).resolve().parent.parent / "src" / "config.json"


def load_config():
    return json.loads(CONFIG_PATH.read_text())


def clamp(v, lo, hi):
    return min(hi, max(lo, v))


def create_state(cfg):
    return {"t": 0.0, "x": 0.0, "v": 0.0, "theta": cfg["start"]["angle"],
            "omega": 0.0, "fallen": False}


def weight_position(s, cfg):
    L = cfg["physics"]["stickLength"]
    return s["x"] + L * math.sin(s["theta"]), L * math.cos(s["theta"])


def auto_control(s, cfg):
    k = cfg["controller"]
    return k["kTheta"] * s["theta"] + k["kOmega"] * s["omega"] + k["kX"] * s["x"] + k["kV"] * s["v"]


def step(s, accel_cmd, cfg):
    if s["fallen"]:
        return s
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

    L = p["stickLength"]
    alpha = (p["gravity"] / L) * math.sin(s["theta"]) \
        - (a_actual / L) * math.cos(s["theta"]) \
        - p["angularDamping"] * s["omega"]
    s["omega"] += alpha * dt
    s["theta"] += s["omega"] * dt

    s["t"] += dt
    if abs(s["theta"]) > p["fallAngle"]:
        s["fallen"] = True
    return s


def push(s, delta_omega):
    s["omega"] += delta_omega


def simulate(cfg, seconds, control=auto_control, push_at=None):
    """Run a scenario; returns (final_state, rows) with rows of (t, x, theta, omega)."""
    s = create_state(cfg)
    rows = []
    n = round(seconds / cfg["physics"]["dt"])
    push_step = None if push_at is None else round(push_at / cfg["physics"]["dt"])
    for i in range(n):
        if i == push_step:
            push(s, cfg["disturbance"]["pushOmega"])
        step(s, control(s, cfg), cfg)
        rows.append((s["t"], s["x"], s["theta"], s["omega"]))
    return s, rows
