# FamilyGuard AI Learning Companion: integration plan

Answers the 22-section specification. Written 24 December 2026.

## 1. What already exists and will be reused

| Need | Already in the project |
|---|---|
| Sign-in, parent and child links, pairing | Parent accounts (email, Google), family and child records, paired device tokens |
| Child app | Android (Kotlin). Screens are plain views; `LearnActivity` is the learning screen |
| Parent app | Flutter, in English, Amharic and Afaan Oromo |
| Backend | NestJS with PostgreSQL (Prisma), audit log, retention job, notifications, weekly summaries |
| Admin panel | `admin-web/`, staff sign-in (optional two-step), roles ADMIN and SUPPORT |
| AI | Server-side Claude client; says "not set up" when there is no key |
| Learning (first version) | Grades 5-8, Math, English, General Science; practice, tutor, earned time, parent progress |
| Wellbeing | Screen time, app usage, limits and reports |

Nothing here is replaced. Each stage adds tables and screens beside what works today.

## 2. Where each section of the specification stands

| § | Area | Before this plan | Stage |
|---|---|---|---|
| 2 | Learning dashboard | One Learn screen | 3 |
| 3 | AI tutor | Teaches by grade and subject; no history of mistakes, no explanation levels | 3 |
| 4 | Admin content, curriculum, verification | Missing | 1 (text), 2 (PDF, question bank, analytics) |
| 5 | Personalized learning, knowledge map | Weakest topic only | 4 |
| 6 | Photo homework | Missing. Needs an AI that reads images; the photo leaves the phone, so parent consent is required | 6 |
| 7 | Student's own documents | Missing | 6 |
| 8 | Examinations | 5-question practice only | 5 |
| 9 | Study planner | Streak only | 5 |
| 10 | Voice tutor | Missing. Amharic and Oromo speech quality on Android must be tested first | 8 |
| 11 | Future skills academy | Missing. Needs written learning paths | 7 |
| 12 | Science laboratory | Missing. Each experiment is a small simulation to build one at a time | 7 |
| 13 | Language learning | English grammar practice only | 7 |
| 14 | Research assistant | Missing. Must cite only sources it was given | 7 |
| 15 | Career guidance | Missing | 8 |
| 16 | Parent academic dashboard | Progress by subject in Family extras | 4 |
| 17 | Wellbeing and study together | Data exists separately | 4 |
| 18 | Achievements | Streak, earned minutes | 5 |
| 19 | Roles (educational admin, reviewer, teacher) | ADMIN and SUPPORT only | 2; teacher with schools later |
| 20 | Safety and privacy | Parent consent switch, questions not stored, retention | Every stage |
| 21 | Future expansion | - | After stage 8 |
| 22 | Way of working | This plan | - |

## 3. Stages

1. **Approved knowledge base.** Admin adds lesson text with its source and page, reviews it, and the tutor answers from approved text and shows the source. *(Built first.)*
2. **Content tools.** *(Built.)* PDF text extraction, curriculum fields (country, curriculum, grade, subject, chapter, topic, objective), question bank with five question types, content roles, coverage figures, reports of wrong answers.
   Left for later: a managed curriculum list to pick from (countries, institutions, academic years), Word and video transcripts, scanned PDFs, comparing references, and exams that use matching, short-answer and essay questions.
3. **Dashboard and tutor.** *(Built.)* The child's learning dashboard, four explanation levels, examples and text diagrams, follow-up conversation, grades 1-12 once content exists.
   Left for later: voice (stage 8), drawn diagrams, learning goals, subjects beyond Math, English and General Science, and university students.
4. **Learning profile and parents.** *(Built.)* Skill level per topic from practice results, parent dashboard with 7 and 30 day views, weekly learning notice, goal notices, shared weekly goals and encouragement, screen time beside study.
   Left for later: exam results and upcoming examinations (stage 5), a downloadable report, AI-written advice.
5. **Exams and planning.** *(Built.)* Timed subject and topic exams with difficulty, auto-marked except essays (checked by the child against the marking guide), exam history, weekly study plan with spaced review, achievements.
   Left for later: study reminders, AI marking of essays, and practice on every topic without an AI key or reviewed questions.
6. **Photos and documents.** *(Built.)* Homework photo help with hints first, and the child's own PDF or text documents with page numbers, both only with the parent's consent.
   Left for later: scanned pages in documents, diagrams and graphs checked against real examples, more than one photo.
7. **Academies.** *(Built.)* Skills paths with fixed outlines and an AI teacher, language practice, a science lab computed on the phone, research helper with notes.
   Left for later: running code, animated experiments, projects checked by a teacher.
8. **Voice and careers.** *(Built.)* Speak a question and hear answers using the phone's own speech, pronunciation practice, career ideas by interest.
   Left for later: Amharic and Oromo voices (depends on the phone), lectures turned into notes, spoken exams.

Each stage ends with tests passing and a try on a real phone before the next starts.

## 4. Knowledge base, not model training

The AI model is not trained or changed. Approved passages are stored in our database; for each question the server picks the passages that fit and sends them with the question. Updating a textbook means editing or archiving passages, with no retraining.

Stage 1 picks passages by shared words. It works for a small library and for Amharic and Oromo text, but misses synonyms. A search by meaning can replace it later without changing the admin screens.

## 5. Decisions the project owner needs to make

- **Textbooks:** which ones, and written permission to use their text.
- **AI cost:** who pays per question, and the daily limit per child (now 20).
- **Teachers:** who reviews content before it is approved.
- **University students:** they are adults; the parent-controls model does not fit them and needs its own account type.
