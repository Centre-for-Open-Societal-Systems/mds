"""Tests for commons_staging_pins.py."""
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("pins", Path(__file__).resolve().parent / "commons_staging_pins.py")
pins = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pins)

UI = "sha256:" + "a" * 64
API = "sha256:" + "b" * 64
VALUES = """openg2p-master-data:
  geoSeed:
    image:
      repository: 1.dkr.ecr.ap-south-1.amazonaws.com/eoan/openg2p-data/master-data-db-seed
      tag: 1.0.2-develop.18@sha256:%s
  masterDataUi:
    # comment
    image:
      repository: 1.dkr.ecr.ap-south-1.amazonaws.com/openg2p/mds/master-data-ui
      tag: d1eb13ededad
      digest: %s
      pullSecrets:
      - ecr-pull-secret
    iamPublicUrl: https://x
  masterDataAPI:
    image:
      repository: 1.dkr.ecr.ap-south-1.amazonaws.com/openg2p/mds/master-data-api
      tag: d1eb13ededad@%s
""" % ("c" * 64, UI, API)


class Pins(unittest.TestCase):
    def test_both_images_by_digest(self):
        self.assertEqual(pins.pins(VALUES), ["openg2p/mds/master-data-ui@digest:" + UI,
                                             "openg2p/mds/master-data-api@digest:" + API])

    def test_a_tag_without_digest_stops(self):
        with self.assertRaises(ValueError):
            pins.pins(VALUES.replace("      digest: %s\n" % UI, ""))

    def test_another_repository_stops(self):
        with self.assertRaises(ValueError):
            pins.pins(VALUES.replace("openg2p/mds/master-data-api", "openg2p/master-data-api"))

    def test_missing_block_stops(self):
        with self.assertRaises(ValueError):
            pins.pins(VALUES.replace("masterDataAPI:", "otherApi:"))

    def test_the_seed_digest_is_not_taken_for_the_ui(self):
        self.assertNotIn("c" * 64, " ".join(pins.pins(VALUES)))


if __name__ == "__main__":
    unittest.main()
