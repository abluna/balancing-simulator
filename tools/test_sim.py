import copy
import math
import unittest

from sim import (auto_control, create_state, derive, energy, load_config, set_wind_enabled,
                 simulate, step, trigger_gust, weight_position, wind_force)

BASE = load_config()
# Most tests run in calm air; the wind tests below switch it back on explicitly.
CFG = {**BASE, "wind": {**BASE["wind"], "enabled": False}}


def with_cfg(base=None, **over):
    cfg = copy.deepcopy(base or CFG)
    for section, values in over.items():
        cfg[section].update(values)
    return cfg


class SimTests(unittest.TestCase):
    def test_uncontrolled_falls(self):
        s, _ = simulate(CFG, 5, control=lambda s, c: 0.0)
        self.assertTrue(s["fallen"])

    def test_auto_balances(self):
        s, _ = simulate(CFG, 30)
        self.assertFalse(s["fallen"])
        self.assertLess(abs(s["theta"]), 0.01)
        self.assertLess(abs(s["x"]), 0.1)
        self.assertLess(abs(s["s"]), 0.01)

    def test_recovers_from_push(self):
        s, _ = simulate(CFG, 13, push_at=3)
        self.assertFalse(s["fallen"])

    def test_base_right_tips_stick_left(self):
        s, _ = simulate(with_cfg(start={"angle": 0.0}), 0.1, control=lambda s, c: 5.0)
        self.assertLess(s["theta"], 0)

    def test_tank_center_position(self):
        s = create_state(CFG)
        s["theta"] = math.pi / 6
        r = CFG["physics"]["stickLength"] + CFG["tank"]["height"] / 2
        x, y = weight_position(s, CFG)
        self.assertAlmostEqual(x, r * 0.5)
        self.assertAlmostEqual(y, r * math.cos(math.pi / 6))

    def test_derived_model_is_sane(self):
        d = derive(CFG)
        self.assertTrue(0 < d["m1"] < d["m_liquid"])
        self.assertAlmostEqual(d["m1"] + d["m0"] - CFG["tank"]["tankMass"], d["m_liquid"])
        self.assertTrue(1 < d["omega1"] < 30)

    def test_energy_drift_shrinks_with_time_step(self):
        def trial(div):
            cfg = with_cfg(physics={"angularDamping": 0, "dt": CFG["physics"]["dt"] / div},
                           tank={"dampingRatio": 0, "sloshLimit": 10}, start={"angle": 0.1})
            d = derive(cfg)
            s = create_state(cfg)
            s["s"] = 0.03
            e0 = energy(s, cfg, d)
            drift = 0.0
            for _ in range(round(0.7 / cfg["physics"]["dt"])):
                step(s, 0.0, cfg, d)
                drift = max(drift, abs(energy(s, cfg, d) - e0))
            self.assertFalse(s["fallen"])
            return drift

        coarse, fine = trial(1), trial(8)
        self.assertLess(fine, 0.2 * coarse)

    def test_liquid_sloshes_when_base_accelerates(self):
        s, _ = simulate(with_cfg(start={"angle": 0.0}), 0.3,
                        control=lambda s, c: 6.0 if s["t"] < 0.15 else 0.0)
        self.assertGreater(abs(s["s"]), 1e-3)

    def test_no_liquid_means_no_slosh(self):
        cfg = with_cfg(tank={"fill": 0})
        s, _ = simulate(cfg, 1, control=lambda s, c: 0.0)
        self.assertEqual(s["s"], 0.0)

    def test_golden_scenario_matches_js(self):
        cfg = with_cfg(start={"angle": 0.02})
        d = derive(cfg)
        s = create_state(cfg)
        for _ in range(round(0.6 / cfg["physics"]["dt"])):
            step(s, math.sin(6 * s["t"]) * 3, cfg, d)
        want = {"x": 0.3368629991668099, "v": 0.9510955656727061, "theta": -0.2405290537010349,
                "omega": -0.9340688869501043, "s": -0.004565031613594267,
                "sd": 0.017986352716673933}
        self.assertFalse(s["fallen"])
        for k, v in want.items():
            self.assertAlmostEqual(s[k], v, places=9, msg=k)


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
            cfg["start"] = {"angle": 0.0}
            s, d = create_state(cfg), derive(cfg)
            trigger_gust(s, cfg, direction)
            for _ in range(round(0.5 / cfg["physics"]["dt"])):
                step(s, 0.0, cfg, d)
            self.assertGreater(s["theta"] * direction, 0)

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

    def test_fall_ends_the_gust(self):
        cfg = windy(gapMin=1000, gapMax=1001)
        s, d = create_state(cfg), derive(cfg)
        trigger_gust(s, cfg, 1)
        for _ in range(round(5 / cfg["physics"]["dt"])):
            step(s, 0.0, cfg, d)
        self.assertTrue(s["fallen"])
        self.assertEqual(s["wind"]["speed"], 0)
        self.assertIsNone(s["wind"]["gust"])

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
            self.assertFalse(s["fallen"], f"seed {seed} fell at t={s['t']}")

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
        want = {"x": 0.05694832112212026, "theta": -0.015718973648196806,
                "omega": -0.02725275441990347, "s": -0.0025807562089875543}
        self.assertFalse(s["fallen"])
        for k, v in want.items():
            self.assertAlmostEqual(s[k], v, places=9, msg=k)


if __name__ == "__main__":
    unittest.main()
