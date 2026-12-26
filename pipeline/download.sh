#!/usr/bin/env bash
# Fetch both raw datasets and check them against the hashes used for this build.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/raw/noshow data/raw/synthea
curl -fsSL -o data/raw/noshow/KaggleV2-May-2016.csv \
  "https://raw.githubusercontent.com/Udurume-Righteous/Medical-Appointment-No-Shows-Analysis/HEAD/KaggleV2-May-2016.csv"
curl -fsSL -o data/raw/synthea/synthea.zip \
  "https://synthetichealth.github.io/synthea-sample-data/downloads/synthea_sample_data_csv_apr2020.zip"
sha256sum -c <<'H'
9132d3e7d0246617df9041d3764f20ad6f08e7b0d9f0997fa254fc5e52eda27d  data/raw/noshow/KaggleV2-May-2016.csv
4194b18c11eaedcf0d5d5dd448d8ac9661f14381e2ef9f109215dc42266cd38a  data/raw/synthea/synthea.zip
H
unzip -q -o data/raw/synthea/synthea.zip -d data/raw/synthea
