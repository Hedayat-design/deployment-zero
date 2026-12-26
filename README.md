# Deployment Zero

A browser game about forward deployed engineering. You put an AI booking agent into a hospital. It breaks something. You read the logs, query the records, find the cause, fix it and leave. Then the hospital runs on without you, to see if the fix holds.

**[Play it](https://hedayat-design.github.io/deployment-zero/)**

![Shift 1: idle chats have used up every database connection](docs/shift-1.jpg)

## Where it stands

| | |
|---|---|
| Five shifts | Built. Each played from briefing to report in a browser |
| Online | Yes, on GitHub Pages. To update it, run the `pages` workflow by hand |
| Tests | 51 pass. Right fixes work and tempting wrong ones fail, on five different random days per case |
| Phone | Works. A computer is better |
| Is it fun, and is it clear? | **Not known.** Nobody but its builder has played it |

## The shifts

| | What you see | What it teaches |
|---|---|---|
| 1 | The agent goes live and the front desk stops working | Load, and what a small test hides |
| 2 | A slow database never recovers | Retries |
| 3 | The chat tells a relative about a diagnosis | Permissions, and naming who was affected |
| 4 | Patients arrive hours late; every system is healthy | Bad data without errors |
| 5 | Two patients per slot; all 40 tests passed | Using a model wrongly |

## How it works

Everything runs in the browser. There is no server, no account and no API key.

- [src/engine/sim.ts](src/engine/sim.ts): the hospital, ten steps a second. Queues, connections, timeouts and retries. Failures come from the settings you deploy, not from a script
- [src/engine/world.ts](src/engine/world.ts): the records, in SQLite, which you query during a shift
- [src/engine/shifts.ts](src/engine/shifts.ts): the five incidents
- [src/engine/judge.ts](src/engine/judge.ts): runs the hospital on after you leave, and once more as if nobody had acted
- [src/ui/](src/ui): the map, charts and controls
- [pipeline/](pipeline): downloads the data, builds the hospital, trains the model

The booking agent follows rules inside the simulation. It does not call a language model.

## The no-show model

Trained on 84,071 real appointments from April and May 2016, tested on 26,450 from June.

| | AUC (0.5 is guessing) |
|---|---|
| **Shipped model** | **0.718** |
| Patients it had never seen | 0.734 |
| Logistic regression | 0.651 |
| Same-day bookings left out | 0.590 |

Most of its skill is knowing that people who book for the same day turn up. It says so here because the headline number hides it.

Gender, welfare status, illness and neighbourhood were left out. Adding them raised AUC by 0.002. For the highest risks the model predicts too many missed visits (40% against 35%).

Do not use it for real patients.

## Set up

```bash
npm ci
npm run dev      # http://localhost:5190
npm test         # about a minute
npm run build    # static site in dist/, works on any host and in any folder
```

The data and model are included. To rebuild them (Git Bash; gives the same files):

```bash
python -m venv .venv && .venv/Scripts/python -m pip install -r pipeline/requirements.txt
bash pipeline/download.sh
.venv/Scripts/python pipeline/build_hospital.py
.venv/Scripts/python pipeline/train_noshow.py
```

## Data and licences

- **Medical Appointment No Shows**, by Joni Hoppen (Kaggle), [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Used to train the model. `public/data/model.json`, `public/data/model_report.json` and `tests/model_parity.json` are derived from it and carry the same licence: **no commercial use**. Downloaded from a copy on GitHub and checked by hash.
- **Synthea** sample patients, by The MITRE Corporation, Apache 2.0. Artificial people. Changed: cut to 1,000 patients with name, birth year and everyday conditions.
- Fonts: Barlow and IBM Plex Mono, SIL Open Font License.
