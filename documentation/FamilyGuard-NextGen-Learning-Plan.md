# Next-generation personalised learning: what is new and how to add it

Compares the "Next-Generation AI-Powered Personalized Learning Platform" specification with what FamilyGuard already has. It extends [FamilyGuard-Learning-Plan.md](FamilyGuard-Learning-Plan.md) and [FamilyGuard-Mistake-Tracking-Design.md](FamilyGuard-Mistake-Tracking-Design.md).

"Built" means the code or the learning plan shows it exists. It does not mean it has been tried with pupils.

## 1. Already there

| Spec § | Need | What exists |
|---|---|---|
| 3 | AI tutor | Explanation levels, examples, text diagrams, follow-ups, hints before answers, told the pupil's repeated mistakes |
| 5 | Knowledge gaps | Small skills, prerequisites, common mistakes, "go back a step" |
| 7 | Generated material | Practice questions; summaries, notes, vocabulary and questions from the pupil's own documents |
| 8 | Multimodal | Homework photo, documents, speaking and listening on the phone, library video and audio, science lab |
| 9 | Exams | Timed subject and topic exams, past papers, history |
| 10 | Admin knowledge centre | Upload, extraction, duplicate warning, answer keys, review, versions, reported answers, quality tests |
| 12 | Spaced revision | Weekly plan with spaced review; a learned skill returns after 3 days |
| 13, 15 | Pupil and parent views | Progress, weak topics, weekly goals, badges, repeated mistakes for parents |
| 18 | Trust and safety | Approved sources, staff review, parent consent, retention, audit log |

## 2. New ideas worth adding

Ordered by how much each helps a pupil for the work it takes.

| # | New idea | Spec § | What it means here | Needs |
|---|---|---|---|---|
| 1 | **Diagnostic test** | 9, 21 | A short first test per subject that fills the skill record, so the app does not start knowing nothing | Labelled questions for each skill |
| 2 | **Understanding is not an exam score** | 2, 9 | Count a skill as secure only after right answers on different days and in different questions; show parents "secure" apart from "exam mark" | Uses the current skill records |
| 3 | **Exam report with a next step** | 9 | After an exam: strongest, weakest, mistakes seen, and what to practise next | Uses current data; no AI needed |
| 4 | **Adaptive difficulty** | 4, 9 | Harder questions after success, easier ones after struggle | Questions already carry a difficulty |
| 5 | **Goal with a date** | 6 | "Master grade 5 fractions by March": a roadmap over the skills, redrawn each week | Skill map for the chosen topic |
| 6 | **Ready-made learning buttons** | 3, 16 | "Teach me from the start", "Test me", "Compare these", "Help with my mistakes" | Tutor prompts and child app |
| 7 | **Flashcards** | 7 | Cards from approved text, repeated at growing intervals | New card records |
| 8 | **Prerequisites across topics** | 11 | A fraction problem can send a pupil back to multiplication | Wider skill map; today it works inside one topic |
| 9 | **What works for this pupil** | 2 | Note whether examples, diagrams or daily-life explanations lead to a right answer afterwards | Many answers per pupil before it means anything |
| 10 | **Trends and readiness** | 17 | "Improving", "needs attention", with how sure we are; never a label on the child | Several weeks of results |
| 11 | **Teacher and class dashboard** | 14 | Common gaps in a class, assignments, comments | School accounts, a teacher role and parent consent |

**Built (ideas 1 to 3), not yet tried on a real phone:**

- **Check what I know** (phone, Exams): up to three questions a skill, 20 at most, least known skills first, no time limit. It is stored as an exam with mode `CHECK` and does not count towards exam achievements.
- **Understanding:** parents see each skill as understands well, learned and to be checked again, or still learning. "Understands well" needs a right answer at least 3 days after the skill was learned.
- **Exam report:** by topic, where the tested skills stand, hints for the mistakes made, and one skill to practise next.

A check needs at least 3 approved, labelled questions in the subject for the pupil's class and language. The new phone and report texts are in English only.

## 3. How the parts share information

```
Approved material ─┐
Skill map ─────────┼─> Questions ─> Practice / exam / diagnostic ─> Skill results
                   │                                                     │
                   └────────────> Tutor <──── Learning profile <─────────┘
                                                     │
                     Plan and goals ── Pupil view ── Parent view ── Teacher view
```

The "digital learning twin" is this learning profile: worked out from skill results, not a separate AI and not a trained model. That keeps it explainable: each statement can point to the answers behind it.

**Roles:** pupil (child phone), parent, content author, content reviewer, admin, and later teacher.

## 4. Order of building

1. **Know the pupil:** ideas 1, 2 and 3.
2. **Adapt:** ideas 4, 5 and 6.
3. **Remember and connect:** ideas 7 and 8.
4. **Learn from use:** ideas 9 and 10, after a trial has produced enough answers.
5. **Schools:** idea 11.

Each step ends with tests and a try on a real phone.

## 5. Later, not now

Collaborative classrooms, virtual laboratories beyond the current lab, project supervision, certification, lifelong and university profiles.

## 6. Decisions for the project owner

- **Open questions:** the specification asks for no limit on topics. The tutor now answers school questions only, which is safer for children. Recommended: keep the limit.
- **Teachers and schools:** is there a school that will try it? Idea 11 is not worth building without one.
- **University students:** they are adults and need an account without parental controls.
- **Content:** every adaptive feature depends on a teacher's skills and labelled questions. This is the main limit, not the code.
- **AI cost and language:** the local model answers in English only; Amharic and Afaan Oromo need a stronger one.

## Exam-based learning path

Built, not yet tried on a phone. **My Learning Path** (child phone) orders a subject by how often each topic was asked in published past and model papers, then keeps every other topic. Each topic has its lesson (approved book text), practice and a short test. It needs no AI key. Books and exam questions are matched by the **same topic name**, so staff must use one spelling. Drawn pictures and video understanding are still to do.

## Picture lessons

Built, not yet tried on a phone. Staff make a picture lesson from an approved passage (drafted by the AI, or written by hand), check the drawings and approve it. The child phone plays it step by step with the phone's voice, from the learning path. Drawings are plain shape data, never code. English only. Lessons from a pupil's own uploads are not built.

## Videos from a pupil's own notes

Built, not yet tried on a phone or with a real AI. Under AI Textbook Assistant, **Make a video from my notes** turns pages of the pupil's own PDF or text file into a narrated picture lesson. It needs the parent's consent for uploads and an AI key, counts against the day's AI questions, is in English, is not reviewed by a teacher (the phone says so) and is not saved.

## Which way of studying works

Built, not yet tried on a phone. On the learning path the server notes whether a pupil read the lesson, watched the picture video, or went straight to practice, and compares the practice scores that followed on the same day. It suggests a way only after two ways have at least 3 practice sets each and one is at least 10 points ahead; all ways stay on offer. Topics differ in difficulty, so this is a rough guide. The thresholds are starting guesses.
