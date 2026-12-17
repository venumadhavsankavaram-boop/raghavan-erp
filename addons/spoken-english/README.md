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
4. When a whole level is right, press **Mark Reviewed** and tick the 7-point checklist.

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
