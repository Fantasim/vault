# Activity panel: questions before I build it

Mockup: https://claude.ai/artifact/PGvHktubnGwtod5tCfRjG9 (boards in `docs/mockup/obsidian/boards/D-Activity-*.dc.html`,
renders in `docs/mockup/obsidian/png/D-Activity-*.png`). A letter under each question is enough. Where I recommend
something I go with it unless you say otherwise. Nothing of this is built yet.

## What the mockup shows

The right column of the home screen becomes: Your space (smaller ring), Downloads (one row of cards you swipe, as in
a file's Details), and a new **Activity** panel. The panel has one line that gives the verdict ("Only your devices"
or "A new device signed in"), a mosaic that shows when, and a tooltip on each day that says what. "See everything"
opens a full Activity page: the same mosaic over 12 weeks, every action of the chosen day, your devices with a
sign-out button each, and "Change password" right next to the warning.

Gold keeps the meaning it already has in the app: not this device.

## Q1. Which mosaic?

- **A. One lane per device (recommended).** The question the panel answers is "was it me?", and a stranger shows as
  a new gold lane that was never there before. It stays readable with 2 to 4 devices.
- B. One lane per kind of action (signed in, added, opened, downloaded, shared), each in its own colour. Livelier,
  shows what happened, but a stranger is only a small gold dot under a day.
- C. One square per day, 20 weeks, like GitHub. The most familiar, shows the longest period, says the least.

Answer: **C** (Louis, 12 Dec 2026), with clearer colour steps: four shades of violet, gold for another device. The
Activity page shows a whole year the same way; it has no "what is counted" list, each action's icon explains itself
in a tooltip.

## Q2. What does the server write down?

Today it records downloads only. For the panel it would also record, per member: signing in (and wrong-password
tries), a device linked, files added, files opened in the page, shared links made and opened, things deleted,
restored, password changed. The server already sees all of this happen; the change is that it keeps a line about it.
It still learns no name and no content: a line holds the time, the device, the address, the kind and the file's id.
`docs/PROTOCOL.md` gets the new section first.

- **A. All of the above, with the file ids (recommended):** "which files did that device open?" is the first thing
  you want to know after a break-in, and your browser can turn the ids into names.
- B. Counts only (42 added, 14 opened), no file ids. Less kept on the server, but the page cannot say which files.

Answer:

## Q3. How long is it kept?

- **A. 1 year, then deleted by the nightly job (recommended).**
- B. 90 days.
- C. For ever.

Answer:

## Q4. Wrong-password tries on your account: show them?

- **A. Yes, as their own line in the list and in the verdict ("3 wrong passwords on 8 Dec") (recommended).**
- B. No.

Answer:

## Q5. When is a device "new"?

- **A. The first 7 days after it first signs in, or until you press "It was me" (recommended).** After that it is
  one of your devices: still gold when it is not the one in your hand, but no warning line.
- B. Every device that is not this one always raises the warning line.

Answer:

## Q6. Who sees it?

Same as the downloads list: only the member, not the admin. I assume yes.

Answer:

## Q7. On a phone

The home screen has no right column there. I would put Activity as a row in More (with a gold dot when there is a
warning) that opens the same page in one column. OK?

Answer:

## Answers (Louis, 12 Dec 2026, in chat)

- Q2: A, with the file ids.
- Q3: A, kept 1 year.
- Q4: A, wrong-password tries are shown.
- Q5: a device that is not this one raises the warning line **always, until "It was me" is pressed** (no 7-day
  limit: "sometimes you don't connect for weeks").
- Q6: only the member.
- Q7: a row in More.
