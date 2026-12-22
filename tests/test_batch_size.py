"""Exercise the image training loop without downloading any datasets."""
import unittest
from unittest.mock import patch

import torch

import trainer
from server import TrainRequest


class BatchSizeTests(unittest.TestCase):
    def test_image_updates_use_requested_batch_size(self):
        request = TrainRequest(
            task='image', dataset='mnist', training={'epochs': 1, 'batch_size': 3},
            model=[{'type': 'Flatten'},
                   {'type': 'Linear', 'params': {'in_features': 4, 'out_features': 2}}])
        images = torch.rand(8, 1, 2, 2)
        labels = torch.arange(8) % 2
        sample = (images, labels, images[:2], labels[:2], {}, [], 2)
        batches = []

        def record_batch(layer, inputs, output):
            if layer.training and isinstance(layer, torch.nn.Linear):
                batches.append(len(inputs[0]))

        with patch.dict(trainer.datasets.SHAPES, mnist=(1, 2, 2)), \
                patch.dict(trainer.datasets.CLASSES, mnist=2), \
                patch.object(trainer.datasets, 'load', return_value=sample), \
                torch.nn.modules.module.register_module_forward_hook(record_batch):
            events = list(trainer.train(request.model_dump()))
        self.assertEqual(events[-1]['type'], 'done')
        self.assertEqual(batches, [3, 3, 2])
        reports = [e for e in events if e['type'] == 'progress']
        self.assertEqual(reports[0]['fraction'], 3 / 18)
        self.assertIn('Scoring', [e['phase'] for e in reports])
        fractions = [e['fraction'] for e in reports]
        self.assertEqual(fractions, sorted(fractions))

    def test_defaults_and_numerical_tasks(self):
        self.assertEqual(trainer.validate_training({}, 'image')[-1], 32)
        for task in ('classification', 'regression'):
            self.assertEqual(trainer.validate_training({'batch_size': 8}, task)[-1], 32)

    def test_image_bounds(self):
        for size in (0, -1, 257, 1.5, True):
            with self.subTest(size=size), self.assertRaisesRegex(ValueError, 'Batch size'):
                trainer.validate_training({'batch_size': size}, 'image')
