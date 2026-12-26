# Note-to-video learning: analysis and design

Status: **step 2 is partly built** (see section 9). The rest is design only. The table in section 1 describes the app before step 2.

## 1. What exists today

| Requirement | Today | Still needed |
|---|---|---|
| Upload PDF, Word, text, images | Staff: PDF, Word, Excel, CSV, text, pictures, video, audio. Pupils: PDF and text | PowerPoint; Word and images for pupils; reading handwriting and scans |
| Large textbooks | Documents up to 10 MB; PDF up to 200 pages; 5 documents per pupil | Background processing, chapter splitting, larger files |
| Choose pages | From and to page | Choose by chapter and topic |
| Teaching script | A picture lesson is at most 8 steps of 400 characters | A full script with objectives, examples and summary |
| Visuals | Circles, boxes, lines, arrows, slices, text | Flowcharts, graphs, tables, formulas, motion, highlighting |
| Voice | The phone's own voice, English | Choice of voice and speed; Amharic and Afaan Oromo |
| Video | Drawings that change as the voice reads. No video file | See section 3 |
| Levels | The pupil's grade | Beginner to professional |
| Ask during the lesson | Tutor on a separate screen | Ask about the step being shown |
| Editing | Staff edit the steps as raw data | A scene editor |
| Quizzes and weak spots | Practice, exams, mistake tracking, learning path | Questions made from the lesson; short answers |
| Teachers | Staff roles: admin, education admin, reviewer | Teacher accounts with their own classes |

None of the AI video features has been tried with a real AI key.

## 2. Architecture

The existing app stays. One new pipeline is added, and everything in it works on **scenes**.

```
upload -> extract text and pictures -> outline (chapters, topics)
       -> script (one topic -> scenes) -> visuals per scene -> voice per scene
       -> check -> review -> play
```

| Module | Job | Builds on |
|---|---|---|
| Ingest | Files to pages of text and pictures | `pdf-reader`, dataset upload |
| Outline | Pages to chapters and topics, each with its page numbers | new |
| Script | One topic and a level to a list of scenes | tutor rules |
| Visuals | A scene to drawing data, checked before storing | `picture.ts` |
| Voice | Scene words to audio with timing | new |
| Jobs | Run the slow steps in the background, with retry and progress | BullMQ and Redis, already used |
| Player | Play, pause, skip, ask | `PictureView`, lesson screen |
| Studio | Edit and regenerate one scene | admin panel |

**A scene** holds: the words to say, the drawing data, the source page numbers, whether it comes from the material or is added by the AI, its audio, and its status. Changing one scene remakes only that scene.

**New tables:** lesson (document or passage, level, mode, status), scene (as above, in order), job (step, progress, error). Audio files go in the existing media storage.

## 3. The three modes

| Mode | What it is | Effort and risk |
|---|---|---|
| A. Presentation | Slides with narration and highlighting | Smallest; extends picture lessons |
| B. Animated | Shapes appear, move and highlight in time with the words | Medium; needs timed drawing data |
| C. Virtual teacher | A presenter beside the visuals | An original cartoon character is medium. A realistic talking person needs a paid outside service; not recommended first |

A lesson is played by the app from scene data. It is small, works on weak connections once downloaded, and can be edited. An exported MP4 file is a later, separate job on the server.

## 4. Workflows

**Pupil:** upload → see chapters and topics → choose one, a level and a mode → watch progress → play → ask or skip → short quiz → another explanation for what was wrong.

**Teacher:** upload → check the outline → generate → edit scenes → approve → share with a class.

**Whole textbook:** the outline is made once. Lessons are generated only when a chapter is opened or a teacher asks, so a book does not cost hundreds of lessons nobody watches.

## 5. Accuracy and safety

- The script may use only the selected pages. Each scene keeps its page numbers, and the player shows them.
- Added examples are marked "extra explanation, not from your book".
- A second AI pass compares each scene with its pages and flags doubts. It reduces errors but does not remove them.
- Formulas are copied from the source and shown as written, not retyped by the AI where this can be avoided.
- Shared lessons need a teacher's approval. A pupil's own lessons are marked "not checked by a teacher".
- Uploading keeps the parent's consent. Text inside a document is material, never instructions.

## 6. Main challenges

| Challenge | Approach |
|---|---|
| Scans and handwriting | A reading step with an image-capable model; show the text for correction before using it |
| Tables, formulas, diagrams in PDFs | Keep the original page picture and show it when extraction is unsure |
| Correct diagrams | A small set of checked shape and chart types, not free drawing |
| Voice and picture in step | Voice per scene, so timing comes from the audio |
| Amharic and Afaan Oromo | Test script and voice quality with native speakers before offering them |
| Long waits | Background jobs; the first scene playable while the rest are made |
| Cost | Count per pupil per day; store and reuse lessons made from the same pages and level |

## 7. Order of work

Each step is usable on its own and ends with tests and a real trial.

1. **Trial what exists** with a real AI key and one phone. Measure cost per lesson and count mistakes.
2. **Outline and scripts:** choose a chapter or topic; longer scripts in scenes with page numbers; levels; background jobs.
3. **Presentation mode:** flowcharts, tables, graphs, highlighting; pause and ask about the current scene.
4. **Scene editor** for staff: edit, reorder, regenerate one scene, preview.
5. **More inputs:** PowerPoint, Word and photos for pupils; scans.
6. **Voices and languages.**
7. **Animated mode, then a cartoon teacher.**
8. **Whole-textbook courses**, teacher accounts and classes, MP4 export.

## 8. Decisions needed

1. **AI provider and monthly budget.** Nothing works without this.
2. **Who first:** pupils' own notes, or teacher-approved lessons from textbooks. Recommended: teacher-approved, because mistakes can be caught.
3. **Voice:** the phone's free voice, or a paid natural voice. Recommended: phone voice for the first trial.
4. **Permission to use the textbooks.**

## 9. Built so far

For a pupil's own document: chapters are found from "Chapter", "Unit" or "Lesson" headings (otherwise parts of 10 pages); a lesson of up to 20 scenes at one of four levels is made in the background; each scene shows its page numbers or says it is extra. Lessons are kept as one record each (not a table of scenes yet) and deleted with the document. Making runs inside the server process, not a job queue, so a restart loses a lesson in progress. It is tested with a stand-in AI only.
