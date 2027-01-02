# Spoken English content (for the Principal)

These files hold the lessons. One file per course:

| File | Course |
|---|---|
| S-F.json, S-L1.json, S-L2.json, S-L3.json | Students: Foundation, Level 1, Level 2, Level 3 |
| T-F.json, T-L1.json, T-L2.json, T-L3.json | Teachers: Foundation, Level 1, Level 2, Level 3 |
| placement.json | The placement test (2 questions per skill per level) |

Every lesson here is a **draft written by Claude for the Principal's review**. Learners see a level only after the
Principal marks it **Reviewed** (Spoken English → Content → Mark Reviewed). The school can switch this check off in Settings.

## The easy way: edit inside the ERP

1. Open **Spoken English → Content**.
2. Pick the course and the lesson. Press **Preview** to see it as a learner does.
3. Press **Edit**, change the text, press **Check**, then **Save** with a short note of what you changed.
   Your saved version replaces the file's version for this school only. Every change is in the change log.
4. Approving (only when Settings → "Principal approves each lesson" is on; Raghavan has it on, other schools get the finished course):
   press **Approve** beside each lesson, or **Quick review** to open 4 sample lessons and approve every Draft lesson of the level at once.
   Each lesson shows **Draft** or **✔ Approved** (who and when). A lesson edited after approval goes back to Draft.
   A level opens to learners once all its lessons are approved.
5. **🖨 Summary sheet** prints a whole level: every lesson's aim, key sentences, tasks and all answers, to scan in about 20 minutes.

## Boards

Each board is its own pack in `boards/<KEY>.json` (CBSE, AP, TS ...). The vendor project keeps every pack. When a school's ERP is
built in the Website Builder, tick "Spoken English add-on" and the school's board(s): only those packs go into that school's ERP.
A school that does not take the add-on gets no course files at all.

## What a lesson holds

`title` / `titleTe`, `skill`, `topics`, `goal`, `explain`, `examples`, `words` (English, Telugu, example),
`passage`, `say` (sentences to read aloud), `recap`, `exercises`, `source`.

Exercise types: `pick` (choose one), `truefalse`, `match` (pairs), `type` (type the answer; `answers` lists
every accepted answer), `order` (put words in order), `dictation` (listen and type).
Every exercise has a `why` that the learner sees after answering. `allowSlip: false` means a one-letter spelling
slip is not accepted (always the case for spelling and dictation).

A lesson with `"ready": false` is an outline only and stays hidden until it is written.

## Teachers who skip Spoken English

Telugu, Hindi, PET and similar teachers do not need the course (Venu, 17 Dec 2026). The school decides who skips, in Settings and under School → Every teacher:

- A teacher whose subjects are all on the "subjects that do not need it" list skips it. The list starts as Telugu, Hindi, Sanskrit, Urdu, Physical Education, PET, PT, Games, Sports, Yoga, Drawing, Art, Music and Dance, and each school can change it.
- A teacher who also teaches English stays in. The Principal can include or skip any teacher by name.
- Non-teaching staff are never counted. These are staff with no subject, no class, no Teacher sign-in, and a job title without "teacher" in it (the "Count teaching staff only" setting).
- A skipped teacher does not see the teachers' course, is not counted in any figure or list, and gets no compulsory work. A skipped class teacher still sees their own class.
- **Teacher Growth (later phase):** Spoken English may only *add* to the Teacher Growth score of teachers who take the course. It must never lower any score, and skipped teachers get no Spoken English line at all.

## The voice that reads the lessons

Every sentence, word and conversation line is recorded once in a clear voice (British pronunciation, steady speed, Indian names said the
Indian way) and kept in `addons/spoken-english-voice/`. All phones play the same recordings. No outside service is used and nothing is paid per listen.

- Written signs are never read out: "PHO-to-graph", "(pause)", "8.30" and "My name is ..." are said as a person would say them.
  The rules are in `public/modules/97-spoken-english-voice.js`.
- A sentence the school has edited has no recording, so the phone's own voice reads it until the recordings are made again.
- Settings: "Use the clear recorded voice" (on) and "Reading speed". The 🐢 button is slower still.
- After changing lessons in these files, run `tools/make-spoken-voice.py` (see the top of that file). Only new sentences are recorded.
  `npm test` fails when a sentence has no recording.
- The Website Builder's ERP zip does not carry the recordings (they are about 65 MB). Copy the folder `addons/spoken-english-voice` into the new
  school's ERP; without it the phone's own voice is used.

## Voice notes

Once a week a learner records a short spoken answer (20 to 60 seconds) to the speaking task of a unit and sends it to the teacher.

- **Parent consent first.** A child can record only after a parent gives consent, either in the app (the family login ticks "I am the parent or guardian") or on a signed paper form that the Principal or Admin records. Consent is for this purpose only. The parent can withdraw it at any time, and withdrawing deletes the child's recordings. Every other lesson works without consent. Teachers' own voice notes need no consent.
- **Who can listen.** For a child: the child (family login), the child's English teacher, the Principal and the Admin. For a teacher: the teacher, the Principal, the Admin and any assessors the school names in Settings. Nobody listens while using "Log in as". Every listen is logged, and the Principal, the Admin and the family can see the log.
- **Marking.** The teacher gives 1 to 4 on each skill of the rubric (Pronunciation, Fluency, Grammar, Vocabulary). The words for each score show beside it. The teacher can also send a note back with a comment for another try. A changed score keeps the old score and the reason.
- **Spot-check.** Each month the Principal listens again to a few notes marked by others (Voice notes tab, "Monthly spot-check"). The number is a setting.
- **Deleting.** Recordings are deleted after the school's retention period (60 days unless the school changes it). The scores and comments stay. The Principal or Admin can also delete one recording, or all of a learner's, on request. Every deletion is logged.
- **Level-up.** When voice notes are on, moving up a level also needs the last 3 marked notes to average at least 3 out of 4. Both numbers are settings.
- **The rubric** can be changed in Settings → Voice notes. Each skill needs four short descriptions. CBSE alignment is the Principal's decision.
- **Writing a unit's speaking task.** A unit can have its own `"voicePrompt"` (and `"voicePromptTe"`). Without one, the task is made from the unit's last speaking lesson and its "Say it" sentences.

## Teacher Growth, parent report and admissions page

- **Teacher Growth.** For teachers who take the course, Teacher Growth gets a "Spoken English (adds only)" part. It comes from the teacher's own lessons and voice notes, and from how many students practise in the sections where they teach English (and their scores). It is counted only when it **raises** the teacher's overall score, so it can never lower anyone. Teachers who skip Spoken English (Telugu, Hindi, PET and others) get no line at all. Nothing shows until the teachers' course is open. Switch and weight: Settings → Teacher Growth and reports.
- **One-page report.** "One-page report" on My progress (and on a learner opened by a teacher) prints the level and what it means, growth since the placement test, units and points, the last three voice-note scores, badges and the next goal, in English with Telugu headings.
- **Admissions page.** The School tab and Admissions & Retention → Strength show the figures for visiting parents: children placed, practising, lessons done, moved up a level this year, voice notes marked, teachers practising. A percentage shows only when enough children are counted (a setting, 20 by default). "Page for visiting parents" prints the level scale, how it works, sample lessons and, once there are enough results, the figures.
