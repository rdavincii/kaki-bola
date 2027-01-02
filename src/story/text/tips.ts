/**
 * Tips about the one-on-one, from the people who know it best. Each is told once, as soon
 * as the story has reached `from`: before the teacher's usual business, or as small talk.
 * Once everything has been heard, small talk comes back to them, so a tip is never lost.
 *
 * Button names are written the way the match shows them: PASS, SHOOT, SKILL MOVE, SPRINT,
 * PRESSURE, TACKLE. Zul repeats the two about defending in his pickup menu (matches.ts).
 */
import type { StepKey } from './flavour';
import type { Script } from './types';

export interface Tip {
  /** Remembered in the save as h_<who>_tip_<key>. Never rename one. */
  key: string;
  from: StepKey;
  script: Script;
}

export const TIPS: Record<string, readonly Tip[]> = {
  ijat: [
    {
      key: 'over',
      from: 'recruit',
      script: [
        ['ijat', 'Free tip: legs shut, no nutmeg, the ball just hits a shin. I have that on video, three angles.'],
        ['ijat', 'So go OVER them. Swipe up on SPRINT, ball comes up, then push the joystick at them. Bye bye!'],
      ],
    },
  ],
  yana: [
    {
      key: 'legs',
      from: 'recruit',
      script: [
        ['yana', 'Everybody here defends like an open gate. Close to the ball, hold PRESSURE and your legs are shut.'],
        ['yana', "Only when you're close. Shut legs turn slowly, so don't stand like that all evening."],
      ],
    },
    {
      key: 'burst',
      from: 'flats',
      script: [
        ['yana', 'Street stance. Hold SKILL MOVE still, sole on the ball, and let them come to you.'],
        ['yana', "Then push the joystick and let go of SKILL MOVE. You're gone, and they're tackling air."],
      ],
    },
  ],
  raju: [
    {
      key: 'low',
      from: 'flats',
      script: [
        ['raju', 'When the ball is in the air, adik, wait. Everything comes down, except the price of sugar.'],
        ['raju', 'When it is low, TACKLE. Too early and you only kick the wind.'],
      ],
    },
    {
      key: 'fake',
      from: 'otai',
      script: [
        ['raju', 'Some of my best shots, adik, I never took.'],
        ['raju', 'Near goal, pull the joystick back and tap SHOOT. They jump, and the ball is still at your foot.'],
      ],
    },
  ],
};
