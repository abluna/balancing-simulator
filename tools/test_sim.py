import copy
import math
import unittest

from sim import (auto_control, create_state, derive, energy, is_upright, joint_position, load_config,
                 set_wind_enabled, simulate, step, trigger_gust, weight_position, wind_force,
                 wrap_angle)
from tune import STATE, linearise

def stayed_upright(s):
    """True if the sticks never left the upright window (balancedTime is the current streak)."""
    return s["balancedTime"] > s["t"] - 1e-9


BASE = load_config()
# Most tests run in calm air; the wind tests below switch it back on explicitly.
CFG = {**BASE, "wind": {**BASE["wind"], "enabled": False}}


def with_cfg(base=None, **over):
    cfg = copy.deepcopy(base or CFG)
    for section, values in over.items():
        cfg[section].update(values)
    return cfg


class SimTests(unittest.TestCase):
    def test_uncontrolled_sticks_swing_down_and_keep_moving(self):
        s, rows = simulate(CFG, 8, control=lambda s, c: 0.0)
        self.assertGreater(max(max(abs(r[2]), abs(r[3])) for r in rows), math.pi / 2)
        self.assertAlmostEqual(s["t"], 8.0, places=6)
        self.assertFalse(is_upright(s, CFG))
        self.assertEqual(s["balancedTime"], 0.0)

    def test_angle_wrapping_and_upright_window(self):
        self.assertAlmostEqual(wrap_angle(2 * math.pi + 0.1), 0.1)
        self.assertAlmostEqual(wrap_angle(-3 * math.pi), math.pi)
        s = create_state(CFG)
        near = auto_control(s, CFG)
        self.assertNotEqual(near, 0)
        s["theta1"] += 2 * math.pi
        self.assertAlmostEqual(auto_control(s, CFG), near)
        s["theta2"] = CFG["physics"]["uprightAngle"] + 0.05
        self.assertEqual(auto_control(s, CFG), 0)

    def test_auto_balances(self):
        s, _ = simulate(CFG, 30)
        self.assertTrue(stayed_upright(s))
        self.assertLess(abs(s["theta1"]), 0.005)
        self.assertLess(abs(s["theta2"]), 0.005)
        self.assertLess(abs(s["x"]), 0.1)
        self.assertLess(abs(s["s"]), 0.01)

    def test_recovers_from_push(self):
        s, _ = simulate(CFG, 13, push_at=3)
        self.assertTrue(is_upright(s, CFG))

    def test_base_right_tips_lower_stick_left(self):
        s, _ = simulate(with_cfg(start={"angle1": 0.0, "angle2": 0.0}), 0.1, control=lambda s, c: 5.0)
        self.assertLess(s["theta1"], 0)

    def test_joint_and_tank_positions(self):
        s = create_state(CFG)
        s["x"], s["theta1"], s["theta2"] = 0.4, math.pi / 6, -math.pi / 6
        l1, l2 = CFG["physics"]["lowerLength"], CFG["physics"]["upperLength"]
        jx, jy = joint_position(s, CFG)
        self.assertAlmostEqual(jx, 0.4 + l1 * 0.5)
        self.assertAlmostEqual(jy, l1 * math.cos(math.pi / 6))
        r = l2 + CFG["tank"]["height"] / 2
        x, y = weight_position(s, CFG)
        self.assertAlmostEqual(x, jx - r * 0.5)
        self.assertAlmostEqual(y, jy + r * math.cos(math.pi / 6))

    def test_derived_model_is_sane(self):
        d = derive(CFG)
        self.assertTrue(0 < d["m1"] < d["m_liquid"])
        self.assertAlmostEqual(d["m1"] + d["m0"] - CFG["tank"]["tankMass"], d["m_liquid"])
        self.assertTrue(1 < d["omega1"] < 30)

    def test_energy_drift_shrinks_with_time_step(self):
        def trial(div):
            cfg = with_cfg(physics={"angularDamping": 0, "baseFriction": 0, "dt": CFG["physics"]["dt"] / div},
                           tank={"dampingRatio": 0, "sloshLimit": 10},
                           start={"angle1": 0.1, "angle2": -0.05})
            d = derive(cfg)
            s = create_state(cfg)
            s["s"] = 0.03
            e0 = energy(s, cfg, d)
            drift = 0.0
            for _ in range(round(0.5 / cfg["physics"]["dt"])):
                step(s, 0.0, cfg, d)
                drift = max(drift, abs(energy(s, cfg, d) - e0))
            return drift

        coarse, fine = trial(1), trial(8)
        self.assertLess(fine, 0.2 * coarse)

    def test_liquid_sloshes_when_base_accelerates(self):
        s, _ = simulate(with_cfg(start={"angle1": 0.0, "angle2": 0.0}), 0.3,
                        control=lambda s, c: 6.0 if s["t"] < 0.15 else 0.0)
        self.assertGreater(abs(s["s"]), 1e-3)

    def test_no_liquid_means_no_slosh(self):
        cfg = with_cfg(tank={"fill": 0})
        s, _ = simulate(cfg, 1, control=lambda s, c: 0.0)
        self.assertEqual(s["s"], 0.0)

    def test_golden_scenario_matches_js(self):
        cfg = with_cfg(start={"angle1": 0.02, "angle2": 0.01})
        d = derive(cfg)
        s = create_state(cfg)
        for _ in range(round(0.6 / cfg["physics"]["dt"])):
            step(s, math.sin(6 * s["t"]) * 3, cfg, d)
        want = {"x": 0.6942764501769366, "v": 1.7670873451973033, "theta1": -1.2539748025618678, "theta2": -0.009759763155682265, "omega1": -4.6287485732185845, "omega2": -0.8619429201433562, "s": 0.0024160371331847586, "sd": -0.08876810900086271}
        for k, v in want.items():
            self.assertAlmostEqual(s[k], v, places=9, msg=k)
        self.assertAlmostEqual(s["baseForce"], 22.892856321142652, places=9)


class WallContactTests(unittest.TestCase):
    """Violent shaking pins the sloshing water against the tank wall without creating energy."""

    def test_pinned_slosh_matches_js_and_stays_bounded(self):
        d = derive(CFG)
        s = create_state(CFG)
        pinned = 0
        for _ in range(round(3 / CFG["physics"]["dt"])):
            step(s, 14.0 if int(s["t"] / 0.4) % 2 else -14.0, CFG, d)
            if abs(s["s"]) >= d["s_max"] and s["sd"] == 0:
                pinned += 1
        self.assertGreater(pinned, 0)
        want = {"x": -1.832900459454626, "v": 2.904873523962811, "theta1": 0.5371155348939682, "theta2": 8.296007289752211, "omega1": -1.322220533130885, "omega2": 8.193777417322384, "s": 0.15, "sd": 0}
        for k, v in want.items():
            self.assertAlmostEqual(s[k], v, places=9, msg=k)
        wild = create_state(CFG)
        for _ in range(round(60 / CFG["physics"]["dt"])):
            step(wild, 14.0 if int(wild["t"] / 0.25) % 2 else -14.0, CFG, d)
        for k in ("theta1", "theta2", "omega1", "omega2", "s", "sd"):
            self.assertTrue(math.isfinite(wild[k]), k)
        self.assertLess(abs(wild["omega1"]), 100)
        self.assertLess(abs(wild["omega2"]), 100)


class CartTests(unittest.TestCase):
    def test_load_pushes_the_free_cart_and_momentum_is_conserved(self):
        cfg = with_cfg(physics={"baseFriction": 0, "maxBaseSpeed": 1e6, "trackHalfWidth": 1e6,
                                "dt": CFG["physics"]["dt"] / 64},
                       tank={"sloshLimit": 10}, start={"angle1": 0.3, "angle2": -0.2})
        d, s = derive(cfg), create_state(cfg)

        def load_momentum(st):
            c1, c2, s2 = math.cos(st["theta1"]), math.cos(st["theta2"]), math.sin(st["theta2"])
            vj = st["v"] + d["L1"] * c1 * st["omega1"]
            vr = vj + d["L0"] * c2 * st["omega2"]
            vs = vj + (d["u"] * c2 - st["s"] * s2) * st["omega2"] + c2 * st["sd"]
            return d["mj"] * vj + d["m0"] * vr + d["m1"] * vs

        widest = 0.0
        for _ in range(round(1.5 / cfg["physics"]["dt"])):
            step(s, 0.0, cfg, d)                      # motor off: only the load pushes the cart
            widest = max(widest, abs(s["x"]))
            self.assertLess(abs(d["m_cart"] * s["v"] + load_momentum(s)), 0.5)
        self.assertGreater(widest, 0.05)


class GainTests(unittest.TestCase):
    def test_committed_gains_stabilise_the_linearised_model(self):
        """Fails if a physics change leaves the gains in config.json unstable (re-run tune.py)."""
        cfg = with_cfg()
        A, B = linearise(cfg)
        k = cfg["controller"]
        gain = {"x": k["kX"], "v": k["kV"], "theta1": k["kTheta1"], "theta2": k["kTheta2"],
                "omega1": k["kOmega1"], "omega2": k["kOmega2"], "s": k["kS"], "sd": k["kSd"]}
        n = len(STATE)
        # closed loop x' = (A + B k) x, with u = sum(k_i x_i)
        M = [[A[i][j] + B[i][0] * gain[STATE[j]] for j in range(n)] for i in range(n)]
        for _ in range(13):                    # M^(2^13): decays to ~0 only if every eigenvalue is inside the unit circle
            M = [[sum(M[i][k2] * M[k2][j] for k2 in range(n)) for j in range(n)] for i in range(n)]
        self.assertLess(max(abs(x) for row in M for x in row), 1e-2)


def windy(**wind):
    return with_cfg(wind={"enabled": True, **wind})


class WindTests(unittest.TestCase):
    def speeds(self, cfg, seconds):
        s, d, out = create_state(cfg), derive(cfg), []
        for _ in range(round(seconds / cfg["physics"]["dt"])):
            step(s, auto_control(s, cfg), cfg, d)
            out.append(s["wind"]["speed"])
        return out

    def test_calm_baseline_has_no_wind(self):
        self.assertTrue(all(v == 0 for v in self.speeds(CFG, 20)))

    def test_schedule_reproducible_per_seed(self):
        a, b, c = (self.speeds(windy(seed=k), 25) for k in (7, 7, 8))
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)
        self.assertTrue(any(v != 0 for v in a))

    def test_gust_shape(self):
        cfg = windy(gapMin=1000, gapMax=1001)
        s, d = create_state(cfg), derive(cfg)
        trigger_gust(s, cfg, 1)
        peak, dur = s["wind"]["gust"]["peak"], s["wind"]["gust"]["dur"]
        self.assertTrue(cfg["wind"]["peakMin"] <= peak <= cfg["wind"]["peakMax"])
        top = last = 0.0
        for _ in range(round((dur + 0.5) / cfg["physics"]["dt"])):
            step(s, auto_control(s, cfg), cfg, d)
            self.assertTrue(0 <= s["wind"]["speed"] <= peak + 1e-9)
            top, last = max(top, s["wind"]["speed"]), s["wind"]["speed"]
        self.assertGreater(top, 0.99 * peak)
        self.assertEqual(last, 0.0)

    def test_force_quadratic_and_signed(self):
        self.assertEqual(wind_force(0, BASE), 0)
        self.assertGreater(wind_force(10, BASE), 0)
        self.assertLess(wind_force(-10, BASE), 0)
        self.assertAlmostEqual(wind_force(20, BASE) / wind_force(10, BASE), 4.0)

    def test_gust_direction_pushes_tank_that_way(self):
        for direction in (1, -1):
            cfg = windy(gapMin=1000, gapMax=1001)
            cfg["start"] = {"angle1": 0.0, "angle2": 0.0}
            s, d = create_state(cfg), derive(cfg)
            trigger_gust(s, cfg, direction)
            for _ in range(round(0.5 / cfg["physics"]["dt"])):
                step(s, 0.0, cfg, d)
            self.assertGreater(s["theta2"] * direction, 0)

    def test_turning_wind_off_cancels_gust(self):
        cfg = windy(gapMin=1000, gapMax=1001)
        s, d = create_state(cfg), derive(cfg)
        trigger_gust(s, cfg, 1)
        for _ in range(200):
            step(s, 0.0, cfg, d)
        self.assertGreater(s["wind"]["speed"], 0)
        set_wind_enabled(s, cfg, False)
        step(s, 0.0, cfg, d)
        self.assertEqual(s["wind"]["speed"], 0)
        self.assertIsNone(s["wind"]["gust"])

    def test_wind_keeps_acting_while_sticks_swing_freely(self):
        cfg = windy(gapMin=1000, gapMax=1001)
        s, d = create_state(cfg), derive(cfg)
        trigger_gust(s, cfg, 1)
        for _ in range(round(0.8 / cfg["physics"]["dt"])):
            step(s, 0.0, cfg, d)
        self.assertGreater(s["wind"]["speed"], 0)
        self.assertIsNotNone(s["wind"]["gust"])

    def test_reenabling_wind_reschedules_next_gust(self):
        cfg = windy()
        s = create_state(cfg)
        set_wind_enabled(s, cfg, False)
        s["t"] = 100.0
        set_wind_enabled(s, cfg, True)
        self.assertTrue(100 + cfg["wind"]["gapMin"] <= s["wind"]["next"] <= 100 + cfg["wind"]["gapMax"])

    def test_auto_controller_survives_gusts(self):
        for seed in (1, 2, 3, 4, 5):
            s, _ = simulate(windy(seed=seed), 60)
            self.assertTrue(stayed_upright(s), f"seed {seed} left the upright window at t={s['t']}")

    def test_golden_wind_scenario_matches_js(self):
        cfg = windy(seed=424242)
        s, d = create_state(cfg), derive(cfg)
        self.assertAlmostEqual(s["wind"]["next"], 4.643539996817708, places=9)
        dt = cfg["physics"]["dt"]
        marks = {5.0: -1.8988724527986607, 5.8: -11.67780032114765, 6.4: -10.610513176132393,
                 13.8: 5.348640856981727, 14.5: 10.180439060529398}
        at = {round(m / dt): m for m in marks}
        for i in range(round(15 / dt)):
            step(s, auto_control(s, cfg), cfg, d)
            if i in at:
                self.assertAlmostEqual(s["wind"]["speed"], marks[at[i]], places=9, msg=f"speed@{at[i]}")
        want = {"x": -0.09827578900485004, "theta1": -0.0031725623661770386, "theta2": -0.00452127616600683, "omega1": -0.06583118083126316, "omega2": -0.05284377540807203, "s": -0.002478286977196144}
        self.assertTrue(stayed_upright(s))
        for k, v in want.items():
            self.assertAlmostEqual(s[k], v, places=9, msg=k)
        self.assertAlmostEqual(s["baseForce"], -0.34361270543894384, places=9)


if __name__ == "__main__":
    unittest.main()
