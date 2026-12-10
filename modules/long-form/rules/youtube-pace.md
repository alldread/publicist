# The YouTube pace: the method

Code: `lib/pace.mjs` (`FORMULA`, `SLIDE_HOLD`, `planFraming`, `paceReport`), `lib/beats.mjs`, the camera in the studio's
`Long` composition. Tests: `tests/pace.test.mjs`, `tests/beats.test.mjs`.

## Where the numbers come from

Ten outlier talking head business videos, coded frame by frame. Their "edited lane" (the ones with an editor) changes
something on screen every 3.8 s and runs busier in the first minute. Every number below is a brand neutral default;
the report after each render (`paceReport`) says where a video landed against it.

| Measure | Target |
|---|---|
| Visual changes a minute | 10.5 (13.6 in the first minute) |
| Face alone on screen | 45% to 85% of the runtime (story heavy videos sit near the top) |
| Full screen graphic, mean hold | 2.8 s (lists stay while they are spoken) |
| Card beside the speaker, mean hold | 4 s |
| Face between two full screen inserts | at least 4 s |
| Longest stretch with nothing changing | 6.5 s |

## Slides (the speaker's own deck, or the drawn second layer)

How long one stays up, by kind, in seconds: line 2.5 to 5 (its reading time), number 3 to 4, card 3 to 3.5, list 3.5
to 7, compare 4 to 6, math 4 to 8, call to action 3.5 to 5. Within that range it stays as long as the speaker talks
over it.

## Punch ins (the camera)

- Only at a breath (a gap of 0.25 s or more between two words); the punch starts on the next word.
- At least 30 s between two punches; never in the first 12 s or the last 10 s.
- Held to the next breath after 4 s, about 7 s at most, then a hard cut back to wide.
- Only on the face: no graphic from 0.3 s before a punch to 0.6 s after it (a lower third is the one exception).
- The cycle: 1.3x hard cut, 1.45x hard cut, a slow push to 1.18x, and round again.
- A webcam is cut like two cameras: in every stretch with only the face, the framing changes on a jump cut.

## The slide aside and the parallax

When a card shows beside the speaker, the picture slides left so the speaker stays balanced in the room left over:
420 px, starting 0.15 s before the card, over 0.5 s on the house ease, and back when the card ends. Two cards closer
than 1.2 s are one stretch, so the speaker never slides back into the second card. On a cutout look the room plate
moves 0.35x of the slide and takes 0.6x of a punch in while the person moves the full amount: true parallax, the
person looks nearer than the room. On plain footage the whole frame moves as one piece.

When a fast hand leaves a half transparent trail in the mask, or the mask grabs a thin thing in the room, sliding the
person off the plate shows it. `lib/mask-check.mjs` scores every sideways beat and render.mjs keeps the speaker
centred there (the card is dropped).
