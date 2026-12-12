"""Generate synthetic V7 wire fixtures using actual firmware classification.
Desktop only. No network, hardware, data files or real trained model.
"""
import json
import os
import sys
from unittest.mock import Mock

sys.path.insert(0, os.path.abspath(sys.argv[1]))
from app.monitor import detection_status, oil_check_label

cases = [
    ("rejected-oil", "PETROLEUM_OIL", "LOW_MODEL_CONFIDENCE", True),
    ("rejected-water", "NORMAL", "SPECTRUM_OUTSIDE_TRAINING_RANGE", True),
    ("unverified-oil", "PETROLEUM_OIL", None, False),
    ("unverified-water", "NORMAL", None, False),
    ("invalid-input", None, "MODEL_INPUT_INVALID", False),
]
output = []
for name, candidate, reason, accepted in cases:
    model = Mock(accepted=accepted)
    model.assess.return_value = (None, None, reason) if reason else (candidate, 0.91, None)
    model.predict.return_value = (candidate, 0.51)
    record = {
        "schemaVersion": 7, "measurementId": name, "measuredAt": None,
        "bootId": "ci-boot", "uptimeTicksMs": 60000, "sensor": "AS7341",
        "excitationMode": "CONTINUOUS_UV",
        "opticalProfile": {"gainCode": 9, "atime": 119, "astep": 599},
        "uvOn": {"f1": 400, "f2": 60, "f3": 20, "f4": 30,
                 "f5": 20, "f6": 40, "f7": 45, "f8": 28},
        "repeatCount": 5, "classification": "INCONCLUSIVE",
        "qualityFlags": ["MODEL_NOT_VALIDATED"],
    }
    detection_status(record, model)
    output.append({"name": name, "payload": record,
                   "label": oil_check_label(record["classification"])})
print(json.dumps(output))
