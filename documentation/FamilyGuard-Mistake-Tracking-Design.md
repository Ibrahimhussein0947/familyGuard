# Mistake tracking: design

Written 25 December 2026. Status: steps 1 to 3 built; step 3 is not yet tried on a real phone. Going back a step stays within the topic being practised. Step 4 is built; the Amharic and Afaan Oromo screen headings still need a native speaker to check them.

## 1. Goal

Today the app knows **where** a pupil is weak (a percentage per topic). This adds **why**: which small skill is missing and which mistake the pupil keeps making.

Example: a pupil writes 1/2 + 1/3 = 2/5. Today this is one wrong answer in "Fractions". With this design it is recorded as "adds the bottom numbers", in the skill "adding unlike fractions".

First version: **grade 5, mathematics, Fractions only**.

## 2. Principles

- People label the mistakes, not the AI. A teacher writes and approves them, so it works with no AI key and in any language.
- One wrong answer is not a diagnosis. A mistake must repeat before anyone is told about it.
- No model is trained.
- The pupil sees help, never a label such as "weak".

## 3. Fractions: skills and mistakes

| # | Skill | Needs first | Common mistake | Wrong answer that shows it |
|---|---|---|---|---|
| F1 | What a fraction means | - | Counts shaded against unshaded parts | 1 of 4 parts shaded, answers 1/3 |
| F2 | Equal fractions | F1 | Adds the same number to top and bottom | 2/3 = ?/12, answers 11 |
| F3 | Comparing fractions | F2 | Thinks a bigger bottom number means a bigger fraction | 1/8 is more than 1/4 |
| F4 | Adding, same bottom number | F1 | Adds the bottom numbers | 1/5 + 2/5 = 3/10 |
| F5 | Adding, different bottom numbers | F2, F4 | Adds the tops and the bottoms | 1/2 + 1/3 = 2/5 |
| F5 | | | Keeps one bottom number without changing the top | 1/2 + 1/3 = 2/3 |

A teacher must check this table before it is used.

## 4. Data

New tables:

| Table | Fields | Notes |
|---|---|---|
| `skills` | id, grade, subject, topic, code, name, order | Name in en, am, om |
| `skill_prerequisites` | skill_id, needs_skill_id | The server refuses loops |
| `mistakes` | id, skill_id, code, description, pupil_hint, parent_advice | Texts in en, am, om |
| `skill_results` | id, child_id, skill_id, question_id, mistake_id (empty if correct or unlabelled), correct, day | Deleted with the child |

Changes to existing tables:

- `learning_questions`: add `skill_id` (optional) and `option_mistakes` (one mistake id or empty per option, same order as `options`).
- `learn_sets`: add the skill and per-option mistakes of each question, so the answer can be marked later.

**Care needed:** `fromBank` in `learn.service.ts` and `fromBankRow` in `marking.ts` shuffle the options. The mistake list must be shuffled in the same order, or mistakes are recorded wrongly. This needs its own test.

Questions with no skill behave exactly as they do today.

## 5. Rules

Kept as pure functions in `backend/src/learn/diagnosis.ts`, so they are unit tested. The numbers are starting guesses to adjust after the pilot.

| State | Rule |
|---|---|
| Not enough yet | Fewer than 3 results for the skill |
| Has a mistake | The same mistake at least 2 times in the last 5 results |
| Needs practice | Under 60% of the last 5, with no repeated mistake |
| Getting there | None of the other states |
| Learned, to be checked | Last 3 correct, on at least 2 different questions |
| Secure | Still correct at least 3 days later |

A run of right answers is looked at before older mistakes, so a pupil who has since got it right is not still reported. Only skills a reviewer has approved are recorded.

What comes next for the pupil:

1. If a skill has a mistake or needs practice, look at the skills it needs first.
2. If one of those is not learned, practise it first (go back a step).
3. Otherwise show the hint for the mistake, then 5 questions on that skill.
4. A "learned" skill comes back after 3 days.

## 6. What each person sees

| Who | What |
|---|---|
| Pupil | After a wrong answer, the hint for that mistake: "Make the bottom numbers the same before adding." Then more practice. |
| Parent | Only repeated mistakes, in plain words with one thing to try: "Selam adds the bottom numbers. Cut a bread into halves and thirds and compare." |
| Admin / teacher | Add skills and mistakes; label each wrong option while writing a question; see which mistakes are most common (counts only, no names). |

The hint is added to the existing `why` text returned after answering, so the first version needs **no change to the Android app**.

The tutor is told the pupil's repeated mistake (the description only, no name), as it is already told the weakest topic.

## 7. Privacy

- Uses the existing learning consent. Nothing new is sent off the server except the mistake description inside a tutor request.
- `skill_results` follows the same retention period as other learning records.
- Parents see only their own child. Staff see totals only.

## 8. Build order

| Step | Work | Done when |
|---|---|---|
| 1 | Tables, admin entry for skills, mistakes and labels | A teacher can enter the Fractions table and label questions |
| 2 | Record results from practice; rules in `diagnosis.ts` | Tests cover each state and the shuffled options |
| 3 | Pupil hint and "go back a step" | Tried on a real phone |
| 4 | Parent view (three languages) and staff counts | A parent can read and act on it |
| 5 | Include exams | Exam answers count too |

## 9. Checking that it helps

Pilot with 10 to 20 pupils for 3 to 4 weeks. Give a short test before and after, using questions they have not practised. Compare with pupils using topic practice only, if possible. Also ask the teacher whether the recorded mistakes match what they see.

A group this small shows whether the idea is promising. It does not prove it.

## 10. Needed before building

- At least **8 approved questions per skill** (about 40), with wrong options labelled.
- A teacher to check the skills, mistakes and questions.
- Amharic and Afaan Oromo texts written by people, not by the local model.
