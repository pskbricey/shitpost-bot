import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from slack_archiver.archive import ArchiveError
from slack_archiver.awards import calculate, load_rules, read_rules
from slack_archiver.presentation import write_presentation


class AwardDescriptionTests(unittest.TestCase):
    def test_custom_description_reaches_presentation_verbatim(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / 'rules.toml'
            description = 'Custom wording · eligibility is editorial'
            config.write_text('[[awards]]\nname = "Custom"\nscope = "brother"\n'
                              'metric = "messages"\ndescription = ' + json.dumps(description) + '\n')
            rules = list(read_rules(config).values())
            snapshot = {"messages": []}
            write_presentation(root, root / 'archive.json', snapshot,
                               calculate(snapshot, rules), rules)
            data = json.loads((root / 'awards.json').read_text())
            self.assertEqual(data['awards'][0]['description'], description)

    def test_description_optional_but_must_be_text(self):
        with TemporaryDirectory() as directory:
            config = Path(directory) / 'rules.toml'
            base = '[[awards]]\nname = "Custom"\nscope = "brother"\nmetric = "messages"\n'
            config.write_text(base)
            self.assertEqual(read_rules(config)['Custom'].description, '')
            config.write_text(base + 'description = 12\n')
            with self.assertRaisesRegex(ArchiveError, 'description must be a string'):
                read_rules(config)

    def test_all_default_awards_have_descriptions(self):
        self.assertTrue(all(rule.description.strip() for rule in load_rules(None).values()))
