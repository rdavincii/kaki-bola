/**
 * What people say when the player just walks up and talks: the town reacting to the story.
 *
 * Each character has lines keyed by story step. The game uses the line for the current
 * step, or the nearest earlier step that has one, so a character only needs a new entry
 * when they have something new to say. A floating talk marker shows over a character
 * until their newest line has been heard.
 *
 * Steps, in order:
 *   intro    stepping out of the house
 *   court    walking to the court (Geng Besi hold it)
 *   raju     just humiliated, Uncle Raju is calling
 *   recruit  finding two teammates
 *   team     has a team, reporting to Uncle Raju
 *   flats    match 1 to play (Budak Flat)
 *   otai     match 1 won, match 2 to play (Otai Mamak)
 *   school   match 2 won, match 3 to play (Harmoni United)
 *   pep      match 3 won, Uncle Raju's last word
 *   final    the final to play (Geng Besi)
 *   free     chapter complete, the town is open
 */
import type { Script } from './types';

export type StepKey =
  | 'intro'
  | 'court'
  | 'raju'
  | 'recruit'
  | 'team'
  | 'flats'
  | 'otai'
  | 'school'
  | 'pep'
  | 'final'
  | 'free';

export type ByStep = Partial<Record<StepKey, Script>>;

export const FLAVOUR: Record<string, ByStep> = {
  /* ---------------- home ---------------- */
  mak: {
    intro: [['mak', "Still here? The court won't come to you. Go, go."]],
    raju: [['mak', 'Why the long face? Tell me at dinner, now go back out there.']],
    flats: [['mak', 'Makcik Kiah says you have a team now. Friends! Bring them for dinner, not all at once.']],
    school: [['mak', 'The uncles at the mamak lost to my child? I am never paying for teh tarik again.']],
    final: [['mak', 'Geng Besi? Play hard, play fair. And balik sebelum Maghrib, final or no final.']],
    free: [['mak', 'An academy. My child. ...Eat first, then tell me everything again from the start.']],
  },
  /* Makcik Kiah: the neighbourhood news service. She tracks the player's rise. */
  kiah: {
    intro: [['kiah', "Eh, you're the one always kicking the wall, kan? My cat cannot sleep."]],
    raju: [['kiah', 'I heard Faris chased you off the court. I hear everything, sometimes before it happens.']],
    flats: [['kiah', 'You have a team now? Wah. I told Makcik Ros, and she told the whole surau.']],
    school: [['kiah', 'You beat the flat boys AND the uncles? I always said that one is special. Ask anyone.']],
    pep: [['kiah', "Harmoni United lost? Their captain's mother is in my chat group, very quiet today."]],
    final: [['kiah', "The whole taman is going to the flyover tonight. I'm bringing kuih, for sale, not free."]],
    free: [['kiah', "An academy scout, in our taman! I'm telling people I taught you to kick."]],
  },

  /* ---------------- the mamak ---------------- */
  /* Uncle Raju with no quest business: "just chatting". */
  raju: {
    intro: [['uncle', 'Teh tarik, one ringgit eighty. Advice is free, but you have not earned any yet.']],
    recruit: [
      ['raju', 'Adi by the court, Mei Ling in the park, Danial at the park gate, Kavi by the school field.'],
      ['raju', 'Any two, adik. Then come back.'],
    ],
    flats: [['raju', "One game at a time. You don't pull the whole pot at once, or you burn yourself."]],
    school: [['raju', 'They talk about you at every table now. I charge extra for gossip, and business is good.']],
    final: [['raju', "I closed the stall, first time in eleven years. Don't waste it."]],
    free: [['raju', 'Academy trials. Hah. If they ask you for a number, eleven was a good one.']],
  },
  sami: {
    intro: [['sami', 'Raju and me, we scored forty goals one season. He will tell you thirty-eight, he is jealous.']],
  },
  lim: {
    intro: [['lim', "Shh. I'm watching the 1998 replay. I make the same pass every time, and it's still perfect."]],
    flats: [['lim', "Running is for people who don't know where the ball is going."]],
    school: [['lim', 'You young people run so much. Very tiring to watch. Well played.']],
    free: [['lim', "When you're famous, remember: pass first, then run. Or better, just pass."]],
  },

  /* ---------------- the kampung court ---------------- */
  din: {
    intro: [['din', 'Thirty years I walked every street here with the post. Every house has a ball behind the door.']],
    raju: [['din', 'Geng Besi come, take the court, leave. In my day you won a court with football, not with faces.']],
    flats: [['din', "When you play us, watch my left foot. Actually, don't. That's why it works."]],
    school: [['din', 'You beat us fair. My left foot sends its regards.']],
    free: [['din', 'Letters I delivered: two million. Kids I saw called to an academy from here: one. Good.']],
  },
  /* Zul: ten years old, self-appointed referee. Runs the pickup games once the player has a team. */
  zul: {
    intro: [['zul', "I'm the referee of this court. Except when Geng Besi plays, they don't listen to whistles."]],
    recruit: [
      ['zul', "No team, no game. I don't make the rules, I only blow the whistle."],
      ['zul', "Come back with two friends. I'll referee you for free."],
    ],
  },

  /* ---------------- Geng Besi ---------------- */
  faris: {
    raju: [['faris', 'Still here? The wall is that way.']],
    recruit: [
      ['faris', 'Lost, adik? The playground is south.'],
      ['jet', 'Say hi to the wall for us! Hahaha!'],
    ],
    flats: [['faris', 'So you found two people to stand next to you. Standing is the easy part.']],
    otai: [['faris', 'I heard you beat some children on a roof. Should I clap?']],
    school: [['faris', 'The uncles? They were slow when I was in primary school.']],
    pep: [['faris', 'Harmoni United play by the textbook. Here, we burn the textbook.']],
  },
  keong: {
    intro: [['keong', 'Hm.']],
    raju: [['keong', 'Move.']],
    recruit: [['keong', 'Not your cage.']],
    otai: [['keong', 'Heard.']],
    pep: [['keong', 'Soon.']],
    free: [['keong', 'Good game. That is all.']],
  },
  jet: {
    intro: [['jet', "Hahaha! ...What? I'm not laughing at you. Yet."]],
    raju: [['jet', 'Hahaha! Your face just now! I wish I had filmed it.']],
    recruit: [['jet', 'You again? This is Gelanggang Besi. No team, no entry, no toilet. Hahaha!']],
    otai: [['jet', 'You beat the flat kids? My little cousin beats the flat kids. Hahaha!']],
    pep: [['jet', 'Okay, the school team, that one is a bit... ha. Ha.']],
    free: [['jet', 'Hahaha! I laughed at you so much. My bad. Pass me the ball sometime.']],
  },

  /* ---------------- Flat Seri Bayu ---------------- */
  amin: {
    intro: [['amin', "Budak Flat! We have a rooftop, a ball, and Chong! The plan is still loading."]],
  },
  siva: {
    intro: [['siva', "CAN'T STOP! I'm on lap forty! Of what? Don't know!"]],
    otai: [['siva', 'You beat us! I ran four kilometres that game! I counted! Worth it!']],
    free: [['siva', "An academy? Do they have running there? I want to go!"]],
  },
  chong: {
    intro: [['chong', 'Keropok? ...No. Get your own.']],
    otai: [['chong', "You play good. Here, one keropok, don't tell Amin."]],
    free: [['chong', 'Academy, ah. They got canteen?']],
  },

  /* ---------------- the school ---------------- */
  haziq: {
    intro: [['haziq', "Sorry, the field is booked for first-team training. You're welcome to watch from the fence."]],
  },
  darren: {
    intro: [['darren', "Can't talk. Second session."]],
    pep: [['darren', "I've added a third session, because of you. Thanks, I think."]],
    free: [['darren', "Academy trials? I'll be there too. I've been training for it since I was six."]],
  },
  prakash: {
    intro: [['prakash', "Shot put champion, three years running. No, you can't hold the medal."]],
    pep: [['prakash', 'You went round me like I was a cone. I respect it.']],
  },

  /* ---------------- the scout ---------------- */
  rahim: {
    school: [
      ['stranger', 'Hm.'],
      ['stranger', "Don't mind me. I am only watching."],
    ],
    final: [['stranger', 'Play your game and pretend I am not here. Most people do.']],
    free: [['rahim', 'Trials are next month, so keep your touch sharp. I will have the notebook.']],
  },
};

/** Recruits once they have joined and hang out on the court. */
export const CREW: Record<string, ByStep> = {
  adi: {
    recruit: [['adi', "So who else is on this team? They'd better keep up."]],
    team: [['adi', "We're a team now. Go tell the uncle before I change my mind. Joking. Mostly."]],
    flats: [['adi', "When do we play? I've been fast all day with nobody to show."]],
    school: [['adi', "Whole taman knows Adi Kilat now. They knew before, but now there's a reason."]],
    final: [['adi', "Faris is quick. I'm quicker. Just get me the ball."]],
    free: [['adi', "Academy trials, weh! They'd better have a long pitch, I need the runway."]],
  },
  meiling: {
    recruit: [['meiling', 'Two is a pass, three is a triangle. Find us a third.']],
    team: [['meiling', "Three. Now it's a triangle. Uncle Raju will want to know."]],
    flats: [['meiling', "Give and go, that's all football is. The rest is people complicating it."]],
    school: [['meiling', "You're reading the pass earlier now. I noticed. I won't say it twice."]],
    final: [['meiling', 'Jet passes to be seen. Watch where he looks, not where he points.']],
    free: [['meiling', "Coach Rahim asked how many assists I had. I said I don't count. I count."]],
  },
  tembok: {
    recruit: [['tembok', 'Who do I stand in front of? Just point.']],
    team: [['tembok', "We're three now, so I'll stand at the back. Tell Uncle Raju I said hello."]],
    flats: [['tembok', "I'll stay back. I like it back there. It's quiet."]],
    school: [['tembok', "Aina made a banner that says GO ABANG. There's a tiger on it."]],
    final: [['tembok', "Keong tackles hard. That's fine. So does a wall."]],
    free: [['tembok', 'You fetched a ball for a little girl and ended up with an academy. Funny how it goes.']],
  },
  kavi: {
    recruit: [['kavi', 'One more player and the equation balances. Go on.']],
    team: [['kavi', 'Three players. The equation balances. Inform the uncle.']],
    flats: [['kavi', "I've calculated our odds. I won't say the number, but it's going up."]],
    school: [['kavi', "Current win rate: one hundred percent. Statistically suspicious. I'll allow it."]],
    final: [['kavi', 'Their goal is the same size as every other goal. I measured. The cannon is ready.']],
    free: [['kavi', 'An academy has proper goals and proper nets. Finally, peer review for the cannon.']],
  },
};

/** Aina, Danial's little sister. Her lines follow the favour, then her brother's team. */
export const AINA = {
  /** Before anyone has asked about the ball. */
  before: [['aina', "I'm six. Abang Danial is a hundred."]],
  /** The player is out looking. */
  search: [['aina', "It's by the big bridge, where the scary boys are. It's a TIGER ball."]],
  /** The player is holding the ball. */
  found: [['aina', 'Is that my tiger? Show Abang Danial! Show him!']],
  /** After Danial has joined. */
  coach: {
    recruit: [['aina', "I'm the coach now. Coach says: win."]],
    school: [['aina', 'I made a banner that says GO ABANG. The tiger is helping.']],
    final: [['aina', "Coach says don't be scared of the cage boys. Coach is a little bit scared."]],
    free: [['aina', 'Coach is proud. Coach wants ice cream.']],
  } as ByStep,
} satisfies { before: Script; search: Script; found: Script; coach: ByStep };
