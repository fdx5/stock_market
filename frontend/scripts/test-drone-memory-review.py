"""No browser or database required. Replay resource regressions in the flight gate."""
from pathlib import Path
import runpy
import unittest

review = runpy.run_path(str(Path(__file__).with_name("check-drone-flight.py")))["memory_review"]


class MemoryReview(unittest.TestCase):
    def setUp(self):
        self.meta = dict(renderer="tidewater-webgpu")
        self.path = [dict(mode="tidewater-webgpu", worldRetained=True, rendererRetained=True,
                          gpuLost=False, duplicateBytes=16, copyBudget=16, tiles=68, tileBudget=68,
                          landmarkLoads=2, siteBudget=2, landmarkUpgrades=2,
                          textures=101, workers=25, heapMiB=180, backingMiB=550+min(i, 3)*70)
                     for i in range(7)]
        self.exit = dict(worldRetained=False, rendererRetained=False, workers=2, heapMiB=42, backingMiB=24)

    def flags(self):
        return review(self.path, self.exit, self.meta)["memoryChecks"]

    def test_first_load_is_not_a_leak(self):
        self.assertEqual(self.flags(), [])

    def test_even_one_dropped_device_or_fallback_fails(self):
        for name,value in [("gpuLost", True), ("mode", "webgl")]:
            with self.subTest(name=name):
                self.path[4][name]=value
                self.assertIn("renderer-transition",self.flags())
                self.path[4][name]=self.path[0][name]

    def test_over_budget_loads_and_copies(self):
        self.path[-1].update(landmarkLoads=3, tiles=69, duplicateBytes=17)
        self.assertEqual(self.flags(), ["geometry-copies","landmark-inflight","tile-cap"])

    def test_unreleased_scene_workers_and_buffers(self):
        self.exit.update(workers=9, backingMiB=151, rendererRetained=True)
        self.assertEqual(self.flags(), ["memory-after-exit","retained-scene","workers-after-exit"])

    def test_watch_late_growth_independently(self):
        for name,step in [("textures",11),("workers",2),("heapMiB",9),("backingMiB",35)]:
            for n,m in enumerate(self.path[3:]):
                m[name]+=n*step
            self.assertIn(name+"-late-growth",self.flags())

    def test_absent_buffer_instrumentation_never_passes(self):
        self.path[1]["backingMiB"]=0
        self.assertIn("missing-buffer-measurement",self.flags())


if __name__ == "__main__":
    unittest.main()
