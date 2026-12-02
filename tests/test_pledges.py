import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.archive import ArchiveError
from slack_archiver.pledges import apply_pledges, load_pledges


class PledgeTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.path = self.root / "brother-mapping.json"
        (self.root / "classes.json").write_text(json.dumps({"classes": [
            dict(name="Spring 2023", year=2023, kd_start=1354, kd_end=1354),
            dict(name="Fall 2023", year=2023, kd_start=1355, kd_end=1377),
        ]}))

    def mapping(self, rows):
        self.path.write_text(json.dumps(dict(classes_file="classes.json", brothers=rows)))

    def test_inclusive_boundaries_exclusions_and_stable_ids(self):
        self.mapping([dict(roster_id=str(kd), kd=kd, slack_user_id=f"U{kd}",
                           excluded=kd == 1377, school_year=4)
                      for kd in (1353, 1354, 1355, 1377, 1378)])
        identities, _ = load_pledges(self.path)
        self.assertIsNone(identities["U1353"]["pledge_class"])
        self.assertEqual(identities["U1354"]["pledge_class"], "Spring 2023")
        self.assertEqual(identities["U1355"]["pledge_year"], 2023)
        self.assertNotIn("U1377", identities)
        self.assertIsNone(identities["U1378"]["pledge_class"])

    def test_totals_include_unmapped_and_awards_keep_identity(self):
        self.mapping([dict(roster_id="KD 1354", kd=1354, slack_user_id="U1", school_year=5)])
        result = dict(brothers=[dict(user="U1", name="Changed nickname", messages=2, omegaluls=10, charlies=3),
                               dict(user="U2", messages=1, omegaluls=4, charlies=2)],
                      awards={"Example": [dict(user="U1")]})
        apply_pledges(result, self.path)
        self.assertEqual(result["awards"]["Example"][0]["pledge_class"], "Spring 2023")
        groups = result["pledge_classes"]
        self.assertEqual([sum(g[m] for g in groups) for m in ("messages", "omegaluls", "charlies")], [3, 14, 5])
        self.assertEqual(groups[-1]["messages"], 1)

    def test_duplicate_slack_ids_fail_instead_of_silently_merging(self):
        self.mapping([dict(roster_id=str(kd), kd=kd, slack_user_id="U1") for kd in (1354,1355)])
        with self.assertRaises(ArchiveError):
            load_pledges(self.path)

    def test_old_balls_groups_earlier_kds_spring_2023_and_explicit_alumni(self):
        (self.root / "classes.json").write_text(json.dumps({"classes": [
            dict(name="old balls", year=None, kd_start=1, kd_end=1353),
            dict(name="Spring 2023", year=2023, kd_start=1354, kd_end=1354, group="old balls"),
            dict(name="Fall 2023", year=2023, kd_start=1355, kd_end=1377),
        ]}))
        self.mapping([dict(roster_id=str(kd), kd=kd, slack_user_id=f"U{kd}")
                      for kd in (1353, 1354, 1355)] + [
                          dict(roster_id="alumnus", kd=None, slack_user_id="UA", pledge_class="old balls")])
        identities, groups = load_pledges(self.path)
        self.assertEqual([g["name"] for g in groups], ["old balls", "Fall 2023"])
        for user in ("U1353", "U1354", "UA"):
            self.assertEqual(identities[user]["pledge_class"], "old balls")
        self.assertEqual(identities["U1354"]["pledge_cohort"], "Spring 2023")
        self.assertEqual(identities["U1354"]["pledge_year"], 2023)
        self.assertEqual(identities["U1355"]["pledge_class"], "Fall 2023")

    def test_unknown_explicit_class_rejected(self):
        self.mapping([dict(roster_id="alumnus", slack_user_id="UA", pledge_class="typo")])
        with self.assertRaises(ArchiveError):
            load_pledges(self.path)


if __name__ == "__main__":
    unittest.main()
