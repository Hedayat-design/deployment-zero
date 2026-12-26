"""Turn the Synthea sample (fully synthetic patients) into the game's hospital records."""
import json
import re
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data/raw/synthea/csv"
OUT = ROOT / "public/data/hospital.json"

# Only everyday conditions are kept. Nobody should meet a pregnancy loss in a game.
CONDITIONS = {
    "Viral sinusitis (disorder)": "Viral sinusitis",
    "Acute viral pharyngitis (disorder)": "Viral sore throat",
    "Acute bronchitis (disorder)": "Acute bronchitis",
    "Prediabetes": "Prediabetes",
    "Hypertension": "High blood pressure",
    "Anemia (disorder)": "Anaemia",
    "Chronic sinusitis (disorder)": "Chronic sinusitis",
    "Otitis media": "Ear infection",
    "Hyperlipidemia": "High cholesterol",
    "Sprain of ankle": "Sprained ankle",
    "Diabetes": "Diabetes",
    "Osteoarthritis of knee": "Knee osteoarthritis",
    "Coronary Heart Disease": "Coronary heart disease",
    "Osteoporosis (disorder)": "Osteoporosis",
}
CLINICS = ["General practice", "Internal medicine", "Cardiology", "Orthopaedics", "Ear, nose and throat"]
DOCTORS = 40
clean = lambda s: re.sub(r"\d+", "", str(s)).strip()


def main():
    patients = pd.read_csv(SRC / "patients.csv")
    patients = patients[patients.DEATHDATE.isna()].sort_values("Id").reset_index(drop=True)
    ids = {pid: i + 1 for i, pid in enumerate(patients.Id)}
    rows = [
        [ids[p.Id], f"{clean(p.FIRST)} {clean(p.LAST)}", int(p.BIRTHDATE[:4])]
        for p in patients.itertuples()
    ]

    cond = pd.read_csv(SRC / "conditions.csv")
    cond = cond[cond.PATIENT.isin(ids) & cond.DESCRIPTION.isin(CONDITIONS)]
    cond = cond.sort_values("START", ascending=False).drop_duplicates(["PATIENT", "DESCRIPTION"])
    cond = cond.groupby("PATIENT").head(3)
    records = sorted([ids[c.PATIENT], CONDITIONS[c.DESCRIPTION], c.START] for c in cond.itertuples())

    prov = pd.read_csv(SRC / "providers.csv").sort_values("Id").head(DOCTORS)
    doctors = [
        [i + 1, "Dr " + clean(p.NAME).split()[-1], CLINICS[i % len(CLINICS)]]
        for i, p in enumerate(prov.itertuples())
    ]
    OUT.write_text(json.dumps({"patients": rows, "records": records, "doctors": doctors},
                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(rows)} patients, {len(records)} clinical records, {len(doctors)} doctors "
          f"-> {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
