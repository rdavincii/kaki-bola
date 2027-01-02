/**
 * The three ladder matches, the pickup games, and the teammates' reactions.
 *
 * offer         the set-up, ends on a choice: `go` or "Not now"
 * again         the short set-up, every time after the first (a refusal, or a retry)
 * win / lose    the first time through. A loss must encourage and point back to the retry.
 * rematch*      after the team is already beaten: friendlies, just for fun
 */
import type { Script } from './types';

export interface MatchText {
  offer: Script;
  again: Script;
  go: string;
  later: Script;
  win: Script;
  lose: Script;
  rematch: Script;
  rematchWin: Script;
  rematchLose: Script;
}

export const MATCH_TEXT: Record<string, MatchText> = {
  /* Budak Flat: all heart, no plan. Amin sets it up in front of Flat Seri Bayu. */
  match_flats: {
    offer: [
      ['amin', "Boss! You're the one Uncle Raju said is coming! We've been warming up since morning!"],
      ['chong', "I've been warming up this keropok."],
      ['amin', 'Budak Flat versus {team}! Rooftop cage, first to five!'],
      ['amin', 'Our plan is simple. Everybody chase the ball!'],
    ],
    again: [['amin', "Boss! Rooftop cage, first to five. We never stopped warming up!"]],
    go: 'Jom, rooftop',
    later: [['amin', "Okay! We'll keep warming up! Siva's been running since Tuesday anyway!"]],
    win: [
      ['amin', 'Waaah. You all actually pass to each other. Is that allowed?'],
      ['chong', 'Good game. I dropped my keropok at two-nil. Worth it.'],
      ['@mate', 'firstWin'],
      ['amin', "You beat us fair, boss. I'm telling the whole block, all eighteen floors!"],
      ['amin', "The uncles at the mamak are next, kan? Careful. They don't run, but the ball does."],
    ],
    lose: [
      ['amin', "We WON? Chong, we won! ...Sorry, boss. First time. Don't know how to act."],
      ['@mate', 'loss'],
      ['amin', "You were close lah. Come back up any time, the rooftop's always open!"],
    ],
    rematch: [['amin', "Boss! Again? We've got a new plan now. Chase the ball, but FASTER!"]],
    rematchWin: [['amin', "Again?! One day we'll get you, boss. One day!"]],
    rematchLose: [['amin', 'WE WON! Chong, write down the date! Use the keropok bag!']],
  },

  /* Otai Mamak: the uncles. Uncle Sami sets it up at the mamak, with Raju heckling. */
  match_otai: {
    offer: [
      ['sami', "So you're the one Raju keeps talking about. Sit, sit. No, stand. You're playing us."],
      ['sami', 'Otai Mamak. Me, Lim and Pak Din. Two hundred years of football and one good knee between us.'],
      ['raju', "Don't let the bellies fool you. Lim hasn't run since 1998, and hasn't misplaced a pass either."],
      ['sami', 'Gelanggang Taman, first to five. Loser pays for the teh.'],
    ],
    again: [['sami', 'Again? Good. Gelanggang Taman, first to five, and the loser still pays for the teh.']],
    go: "You're on, Uncle",
    later: [['sami', 'No hurry. At our age we are very good at waiting.']],
    win: [
      ['sami', 'Aiyo. My legs said yes. My lungs said, who is this?'],
      ['lim', 'You moved us around. Nobody has moved me around since 1998.'],
      ['din', 'Thirty years I delivered letters. Today the kids delivered one to us.'],
      ['raju', "They're telling the whole stall already. By tonight you'll have won ten-nil."],
      ['raju', 'One more. Harmoni United, the school first team. They train properly.'],
      ['raju', 'Find Haziq at the school gate. And drink some water first.'],
    ],
    lose: [
      ['sami', "Hah! Still got it, Lim, did you see? Don't tell my doctor."],
      ['lim', "You chase the ball too much. Let the ball do the running, it's younger than all of us."],
      ['raju', "Don't sulk. Losing to old men is education. Drink something, then go again."],
    ],
    rematch: [['sami', 'Back again? Good. My doctor says I need exercise, and you are exercise.']],
    rematchWin: [['sami', "Teh's on us. Again. My wallet is getting thin."]],
    rematchLose: [['sami', "Experience, adik. You can't buy it and you can't outrun it."]],
  },

  /* Harmoni United: the school first team. Haziq is polite, and ruthless. */
  match_school: {
    offer: [
      ['haziq', '{team}, right? Budak Flat, then the uncles. Well done. I mean that sincerely.'],
      ['haziq', "I'm Haziq, captain of Harmoni United. We train six days a week, and on Sundays we review."],
      ['darren', 'Twice a day, actually. I did my second session before breakfast.'],
      ['haziq', "We'd be glad to play you. Please don't take it personally when we don't go easy."],
    ],
    again: [['haziq', "Welcome back. Same field, same rules, and we still won't go easy."]],
    go: "Wouldn't want you to",
    later: [['haziq', "Of course. We'll be here. We're always here."]],
    win: [
      ['haziq', '...That was not in our review notes.'],
      ['prakash', "I can throw a shot put fourteen metres. Couldn't throw you lot off the ball."],
      ['@mate', 'bigWin'],
      ['haziq', 'You earned it. Good game, {name}.'],
      ['haziq', "One thing. The man by the fence with the notebook came to watch us. He's been watching you."],
      ['@mate', 'seeRaju'],
    ],
    lose: [
      ['haziq', "Good game. You're better than the score, and I don't say that to be polite."],
      ['haziq', "We've drilled together for three years. You've had a few days. Come back."],
      ['@mate', 'loss'],
    ],
    rematch: [['haziq', "A friendly? Certainly. We've prepared a review of our last match. Forty pages."]],
    rematchWin: [['haziq', "Noted. We'll adjust."]],
    rematchLose: [['haziq', 'Thank you for the game. We adjusted.']],
  },
};

/**
 * Pickup games at the kampung court, run by Zul the self-appointed referee. `offer` and
 * `again` end on the choice of game: one button per game, named after its fixture.
 * `again` is used in turn, one per match played. The games themselves are in PICKUP_GAMES.
 */
export const PICKUP = {
  offer: [['zul', 'Referee Zul, at your service! The next taman is here, and today YOU pick the rules.']],
  again: [
    [['zul', "Pick a game, boss. I'll be fair. Mostly."]],
    [['zul', "Which one? Referee's tip: hold PRESSURE close to the ball and nobody goes through your legs."]],
    [['zul', "Which one? Referee's tip: ball in the air, you wait. When it comes down low, TACKLE."]],
  ],
  go: 'Jom main',
  later: [['zul', 'Okay. My whistle and I will wait.']],
} satisfies { offer: Script; again: Script[]; go: string; later: Script };

/**
 * One entry per fixture in PICKUP_FIXTURES.
 *
 * explain     how it is played, told once, ends on a choice: PICKUP.go or "Not now"
 * win / lose  one is picked each time, in turn. A game can also end on time, so never say
 *             how the score came about or, in Last Man Standing, that nobody is left.
 */
export interface PickupText {
  explain?: Script;
  win: Script[];
  lose: Script[];
}

export const PICKUP_GAMES: Record<string, PickupText> = {
  pickup: {
    win: [
      [['zul', "Full time! {team} wins! I'd give you a trophy, but I only have this whistle."]],
      [['zul', "Full time! Another one for {team}. I'm running out of pages in my scorebook."]],
      [['zul', 'Full time! {team} again! The other taman is asking for your autograph. I said five ringgit.']],
    ],
    lose: [
      [['zul', 'Full time! The next taman takes it. Rematch any time, the referee is always free.']],
      [['zul', 'Full time! Close one. The referee saw nothing wrong, and the referee sees everything.']],
    ],
  },

  pickup_panna: {
    explain: [
      ['zul', 'Panna Rules, 2 lawan 2! Beat a player: 1 point, over the head: 2, through the legs: 3 and I scream.'],
      ['zul', 'Points sleep in the bank until you score, then you get all, plus 1. If THEY score first, habis.'],
    ],
    win: [
      [['zul', "Full time! {team} wins! I added up all those points in my head. Cikgu won't believe it."]],
      [['zul', 'Full time! {team} takes it! The next taman is walking home with their legs shut, just in case.']],
      [['zul', "Full time! {team} wins! Biggest bank robbery in this taman, and I'm the only witness."]],
    ],
    lose: [
      [['zul', 'Full time! The next taman takes it. Points in the bank are not points yet, boss, so go and SCORE.']],
      [['zul', 'Full time! They win. Next time hold PRESSURE close to the ball: legs shut, no three points for them.']],
      [['zul', "Full time! Their bank was bigger today. Don't worry, ours opens again in two minutes."]],
    ],
  },

  pickup_lastman: {
    explain: [
      ['zul', "Last Man Standing: score, and one of your team must walk off. That's the PRIZE, don't ask me why."],
      ['zul', 'First side with nobody left wins. You stay till the end, boss, so the last goal is yours. Jangan malu.'],
    ],
    win: [
      [['zul', "Full time! {team} wins by having fewer people. I'm the referee and I still find it suspicious."]],
      [['zul', 'Full time! {team} wins! Some people rest, some people sweat. Thank you for sweating, boss.']],
      [['zul', 'Full time! {team} wins! In my report I wrote: first to go home, first place.']],
    ],
    lose: [
      [['zul', 'Full time! They got to sit down first. Drink some water, boss, then we go again.']],
      [['zul', 'Full time! The next taman has fewer people left, so they win. Yes, I checked the rules twice.']],
      [['zul', 'Full time! Too many {team} players still standing, so you lose. Only on my court, boss.']],
    ],
  },
};

/**
 * Lines for ['@mate', key]: spoken by the player's first starting teammate.
 * Every key needs a line from all four recruits. A list of lines is used in turn,
 * so a moment that can repeat (a loss) does not repeat its words.
 */
export const MATE: Record<string, Record<string, string | readonly string[]>> = {
  /** After the first win of the ladder. */
  firstWin: {
    adi: 'One-nil to us in the standings! Me personally, I scored more than one.',
    meiling: 'They chased the ball and we moved it. That is the whole game.',
    tembok: 'They were so small. I was scared to step on one.',
    kavi: 'Sample size of one, but the results are promising.',
  },
  /** After beating the school team. */
  bigWin: {
    adi: "We beat the SCHOOL TEAM. I'm going to be unbearable. More unbearable.",
    meiling: 'They had a system, we had each other. I prefer ours.',
    tembok: "Aina says we're famous now. She's charging her friends to meet me.",
    kavi: "Three from three. That's not luck anymore, that's a trend.",
  },
  /** Sends the player back to Uncle Raju before the final. */
  seeRaju: {
    adi: 'Jom! Uncle Raju said come find him after. Race you there.',
    meiling: 'Uncle Raju asked us to come by after. He had his serious face on.',
    tembok: 'Uncle Raju wants to see you before the final. He said it nicely, but twice.',
    kavi: 'Uncle Raju wants a word before the final. Probably a tea metaphor.',
  },
  /** After any loss. Encourage, never blame. */
  loss: {
    adi: [
      "We lost? Nobody tell anyone. Again. Now. I'm not even tired.",
      'Okay, that one hurt. Same again, but this time we win. Simple.',
    ],
    meiling: [
      'We rushed. Slow the first touch and the whole game slows with it.',
      "Look up before the ball arrives. The pass is already there, we just aren't seeing it.",
    ],
    tembok: [
      'My fault. I was being too gentle. Next time, a bit less gentle.',
      "Aina says we lost because I didn't roar. Next time, I roar.",
    ],
    kavi: [
      "Failure is data, and we have a lot of data now. Let's use it.",
      'New hypothesis: we shoot more. I volunteer to test it.',
    ],
  },
  /** The final, won. */
  finalWin: {
    adi: 'WE BEAT GENG BESI! Somebody write it on the flyover!',
    meiling: "...That last move. I'd watch that again.",
    tembok: 'Aina, did you see? ...She slept through the whole final.',
    kavi: "Final data point collected. Conclusion: we're good.",
  },
  /** The final, lost with respect. */
  finalRespect: {
    adi: "We lost. So why is everyone clapping? ...Okay. I'll take it.",
    meiling: "We lost the score, not the game. There's a difference.",
    tembok: "I'm sorry. I stopped nearly all of them.",
    kavi: "A narrow loss to the top-rated side. Statistically, that's a statement.",
  },
};
