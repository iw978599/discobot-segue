# Segue

One unbroken mix out of several [Discobot](https://github.com/iw978599/discobot) songs.

**Open it: https://iw978599.github.io/discobot-segue/**

A DJ works with finished recordings, so matching two songs means stretching one of them. A Discobot song is
still notes, so Segue plays both songs again: at one tempo that slides from the first to the second, with the
second moved by a semitone or two if the keys would clash, and with the kick and bass handed over on the bar.
Then it makes an MP3 of the whole set, which can also be watched, or made into a video, in
[Mirrorball](https://github.com/iw978599/discobot-mirrorball).

Songs come from a link, a project file, the projects Discobot keeps in the same browser, or Discobot's sample
songs. Everything happens in the browser and nothing is uploaded. A link to a set holds only which songs, which
bars and which joins.

## What it cannot do

- Guest instruments play only inside Discobot, so a song that uses one is mixed without it. The page says so.
- A song's imported recordings are heard when they come in its project file or are in this browser.
- Songs that count their bars differently (5/4 into 4/4) take turns instead of overlapping.
- One song can fill at most about eight minutes of a mix.

## Working on it

```bash
git clone --recurse-submodules https://github.com/iw978599/discobot-segue.git
npm ci
npm run dev          # http://localhost:3300/discobot-segue/
npm run typecheck
npm test
```

- `src/mix/key.ts`: what key a song is in, and how far apart two are.
- `src/mix/plan.ts`: the set worked out: which bars, tempos, parts and levels, and when. Numbers only.
- `src/mix/mixdown.ts`: the plan made into sound, song by song, by Discobot's own export.
- `src/mix/level.ts`: loudness (ITU-R BS.1770) and the limiter.
- `src/set.ts`: a set as text, for links and for keeping.
- `src/roll.ts`: the picture, each song an ink.

Discobot is in `vendor/discobot`, pinned to a commit. GPL-3.0, as Discobot is. The MP3 encoder is LAME through
lamejs (LGPL-3.0), in a file of its own. The typeface is Bricolage Grotesque (SIL Open Font License 1.1).
