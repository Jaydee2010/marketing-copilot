import { GoogleGenAI } from '@google/genai';
import { Campaign, ContentPillarId, SlideTheme, BuyingMotivation, CtaType, CtaBatchValidation } from '../src/types/index';
import { db, CALCULATOR_URL } from './db';

function getAiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

export { CALCULATOR_URL };

// Rotated wording variants for Calculator CTA (preserving exact URL)
export const CALCULATOR_CTA_VARIANTS = [
  `Find out what missed calls could be costing your garage door business. Run your numbers here: ${CALCULATOR_URL}`,
  `Stop guessing. Plug your own numbers into the free garage door revenue-loss calculator: ${CALCULATOR_URL}`,
  `Every unanswered emergency call is a customer calling your competitor. See what those leaks could add up to: ${CALCULATOR_URL}`,
  `How much revenue could missed calls be costing your garage door business? Run your numbers free: ${CALCULATOR_URL}`,
];

// Approved alternative CTAs
export const APPROVED_ALTERNATIVE_CTAS = {
  dm_calculator: {
    key: 'dm_calculator' as const,
    name: 'DM Calculator CTA',
    copy: 'DM me CALCULATOR and I’ll send you the free garage door revenue-loss calculator.',
    slideHeadline: 'Get The Free Revenue-Loss Calculator',
    slideAction: 'DM "CALCULATOR" 💬',
    slideMetric: { value: 'DM "CALCULATOR"', label: 'Direct Message For Free Link' },
  },
  demo_cta: {
    key: 'demo_cta' as const,
    name: 'Demo Voice Agent CTA',
    copy: 'Want to hear how an AI voice agent handles garage door calls? Go to the link in my bio and call the demo yourself.',
    slideHeadline: 'Try The Garage Door Voice Agent Demo',
    slideAction: 'TRY DEMO AGENT 👉',
    slideMetric: { value: 'TRY THE DEMO', label: 'Call 24/7 Agent in Bio Link' },
  },
  dm_conversation: {
    key: 'dm_conversation' as const,
    name: 'Conversation CTA',
    copy: 'Interested in handling more missed calls? DM me and let’s talk.',
    slideHeadline: 'Ready to Stop Missing Service Calls?',
    slideAction: 'SEND A DM 💬',
    slideMetric: { value: 'LET’S TALK', label: 'DM Me Directly To Discuss' },
  },
};

interface GenerateCampaignParams {
  pillarId?: ContentPillarId;
  buyingMotivation?: BuyingMotivation;
  ctaType?: CtaType;
  customTopic?: string;
  theme?: SlideTheme;
  targetSlot?: string; // e.g. "08:15"
  hasJoke?: boolean;
}

/**
 * Strips internal structural prefixes (Scene 01, The Hook, The Consequence, etc.)
 * and converts them to professional trade contractor category badges.
 */
export function cleanSlideMetaLabels(rawLabel: string, slideNum: number, hasJoke = false): string {
  if (!rawLabel) return hasJoke && slideNum === 1 ? 'TRADE HUMOR' : 'FIELD REALITY';
  const upper = rawLabel.toUpperCase();
  if (upper.includes('SCENE 01') || upper.includes('THE HOOK') || upper.includes('HOOK')) {
    return hasJoke ? 'TRADE HUMOR' : 'FIELD REALITY';
  }
  if (upper.includes('SCENE 02') || upper.includes('REALITY') || upper.includes('REAL-LIFE')) {
    return 'EMERGENCY DISPATCH';
  }
  if (upper.includes('SCENE 03') || upper.includes('CONSEQUENCE')) {
    return 'REVENUE LEAK';
  }
  if (upper.includes('SCENE 04') || upper.includes('INSIGHT')) {
    return 'CONTRACTOR MATH';
  }
  if (upper.includes('SCENE 05') || upper.includes('PROCESS')) {
    return 'AI CALL INTAKE';
  }
  if (upper.includes('SCENE 06') || upper.includes('OUTCOME')) {
    return 'OWNER FREEDOM';
  }
  if (upper.includes('SCENE 07') || upper.includes('NEXT STEP') || upper.includes('CTA')) {
    return 'TAKE ACTION';
  }
  return rawLabel.replace(/scene\s*\d+\s*(\/\/|:|-)\s*/gi, '').trim() || 'TRADE REALITY';
}

/**
 * Strips accidental internal outline prefixes like "The Real-Life Moment: " or "The Consequence: "
 */
export function cleanHeadlinePrefixes(rawHeadline: string): string {
  if (!rawHeadline) return '';
  return rawHeadline
    .replace(/^(the real-life moment|the consequence|the business insight|the practical process change|the practical change|the owner's outcome|the outcome|the hook|hook|consequence):\s*/i, '')
    .trim();
}

// Bounded exponential backoff retry helper
async function retryWithBackoff<T>(fn: () => Promise<T>, maxRetries = 2, initialDelayMs = 1000): Promise<T> {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      return await fn();
    } catch (err: unknown) {
      attempt++;
      const errorMessage = err instanceof Error ? err.message : String(err);
      const isQuotaError = errorMessage.toLowerCase().includes('quota') || errorMessage.includes('429');
      if (isQuotaError) {
        console.warn('[Gemini Service] Quota error encountered (429):', errorMessage);
        // Record quota exhaustion in database to avoid spamming Gemini while in cooldown
        db.recordGeminiQuotaExhausted(errorMessage, 58959);
        db.addLog({
          campaignId: 'system',
          campaignTitle: 'Gemini Quota Notice',
          platform: 'linkedin',
          action: 'scheduled_trigger',
          status: 'paused',
          message: 'Gemini Free Tier daily request limit reached (20 req/day). Seamlessly activating autonomous trade campaign generator to maintain scheduled posting without interruption.',
        });
        throw new Error(`QUOTA_EXHAUSTED: ${errorMessage}`);
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      const delay = initialDelayMs * Math.pow(2, attempt - 1);
      console.warn(`Gemini API transient failure (attempt ${attempt}/${maxRetries}), retrying in ${delay}ms...`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error('Retry exhausted');
}

/**
 * Normalizes CTA type into one of the four official types:
 * 'calculator' | 'dm_calculator' | 'demo_cta' | 'dm_conversation'
 */
export function normalizeCtaType(cta?: string): 'bio_calculator' | 'bio_voice_agent' | 'bio_hub' | 'dm_calc_or_voice' {
  if (!cta) return 'bio_calculator';
  if (cta === 'bio_calculator' || cta === 'calculator') return 'bio_calculator';
  if (cta === 'bio_voice_agent' || cta === 'demo_cta' || cta === 'demo_call') return 'bio_voice_agent';
  if (cta === 'bio_hub') return 'bio_hub';
  if (cta === 'dm_calc_or_voice' || cta === 'dm_calculator' || cta === 'dm_conversation') return 'dm_calc_or_voice';
  return 'bio_calculator';
}

/**
 * Returns platform-adapted caption and Slide 7 copy for a given CTA
 * Rule: 3 posts leading to bio (calculator, voice agent, or hub) + 1 post leading to DM ("CALC" or "VOICE")
 */
export function getCtaCopy(
  ctaType: CtaType,
  rotationVariantIndex = 0,
  demoPhoneNumber = '(844) 385-DOOR',
  websiteUrl = 'https://stepstoneai.agency'
) {
  const normalized = normalizeCtaType(ctaType);

  if (normalized === 'bio_calculator') {
    return {
      type: 'bio_calculator' as const,
      url: CALCULATOR_URL,
      // LinkedIn ONLY: Direct clickable link in post commentary!
      linkedinCta: `\n\nHow much revenue could missed calls be costing your garage door business? Run your own numbers with our free contractor calculator right here:\n👉 ${CALCULATOR_URL}`,
      // Instagram: Direct to link in bio (Instagram does not support clickable caption links)
      instagramCta: `\n\n📊 Want to run your numbers? Tap the link in our bio to calculate how much revenue missed calls could be costing your garage door shop!`,
      slideHeadline: 'How Much Revenue Are Missed Calls Costing You?',
      slideBody: 'Tap the link in our bio to calculate your missed repair revenue with our free interactive contractor tool.',
      slideActionText: '🔗 TAP LINK IN BIO',
      slideMetric: {
        value: 'LINK IN BIO',
        label: 'Free Revenue Calculator',
      },
    };
  }

  if (normalized === 'bio_voice_agent') {
    return {
      type: 'bio_voice_agent' as const,
      url: undefined,
      // LinkedIn ONLY: Direct clickable link in post commentary!
      linkedinCta: `\n\nWant to hear how an AI voice agent answers and triages garage door emergency calls 24/7? Test the live interactive voice agent demo directly here:\n👉 ${websiteUrl}\n(Or dial our live 24/7 contractor test line: ${demoPhoneNumber})`,
      // Instagram: Direct to link in bio
      instagramCta: `\n\n🎧 Curious how an AI voice agent answers and triages garage door emergency calls? Tap the link in our bio to test the live voice assistant demo right now!`,
      slideHeadline: 'Hear The Garage Door AI Call Handler in Action',
      slideBody: 'Tap the link in our bio to test our live AI voice agent demo and hear how it captures emergency repair jobs.',
      slideActionText: '🎙️ TEST DEMO IN BIO',
      slideMetric: {
        value: 'LINK IN BIO',
        label: 'Live Voice Agent Demo',
      },
    };
  }

  if (normalized === 'bio_hub') {
    return {
      type: 'bio_hub' as const,
      url: undefined,
      // LinkedIn ONLY: Direct clickable links in post commentary!
      linkedinCta: `\n\nReady to stop evening phone tag and protect high-margin repair jobs? Test both contractor tools directly below:\n📊 Free Revenue Calculator: ${CALCULATOR_URL}\n🎙️ Live AI Voice Agent Demo: ${websiteUrl}\n(Or test by phone 24/7: ${demoPhoneNumber})`,
      // Instagram: Direct to link in bio
      instagramCta: `\n\n🛠️ Stop letting high-ticket jobs slip to competitors while you're on a ladder. Tap the link in our bio to access our free revenue calculator and live AI call agent demo!`,
      slideHeadline: 'Stop Losing Emergency Calls While On The Ladder',
      slideBody: 'Tap the link in our bio to access our free garage door revenue calculator and live AI call agent demo.',
      slideActionText: '🔗 CHECK LINK IN BIO',
      slideMetric: {
        value: 'LINK IN BIO',
        label: 'Calculator & Voice Demo',
      },
    };
  }

  // dm_calc_or_voice
  return {
    type: 'dm_calc_or_voice' as const,
    url: undefined,
    // LinkedIn: DM keyword or direct calculator link
    linkedinCta: `\n\nWant the direct link sent to your inbox? Send me a DM with "CALC" for the free revenue calculator or "VOICE" for the live AI voice demo link—or calculate your missed revenue directly here:\n👉 ${CALCULATOR_URL}`,
    // Instagram: DM keyword
    instagramCta: `\n\n💬 Want the direct links sent to your inbox? Send a DM with "CALC" for the free revenue calculator or "VOICE" for the live AI call agent demo, and we'll message them right over!`,
    slideHeadline: 'Want The Free Calculator or Voice Demo?',
    slideBody: 'Send us a direct message with "CALC" or "VOICE" and we will send the direct link straight to your inbox.',
    slideActionText: 'DM "CALC" OR "VOICE" 💬',
    slideMetric: {
      value: 'DM "CALC"',
      label: 'Direct Link to Your Inbox',
    },
  };
}

const TRADE_TECHS = ['Dave', 'Mike', 'Tyler', 'Marcus', 'Carlos', 'Jason', 'Brian', 'Frank'];
const TRADE_TOWNS = ['Westlake', 'Oak Ridge', 'Lakewood', 'Pinecrest', 'Riverdale', 'Northfield', 'Highland Park', 'Meadowbrook'];
const TRADE_TICKETS = ['$340', '$380', '$420', '$460', '$490'];

/**
 * Autonomous Trade Campaign Engine (Zero-Failure Fallback):
 * Dynamically generates authentic, compliant 7-slide B2B campaigns tailored for US garage door companies.
 * Enforces:
 * - Exactly 7 slides
 * - Trade badges (FIELD REALITY, EMERGENCY DISPATCH, REVENUE LEAK, CONTRACTOR MATH, AI CALL INTAKE, OWNER FREEDOM, TAKE ACTION, TRADE HUMOR)
 * - Relatable garage door humor on Slide 1 when hasJoke is true
 * - Direct clickable URLs on LinkedIn captions ONLY
 * - Link in Bio / DM keywords on Instagram captions
 */
export function generateCampaignOfflineFallback(params: GenerateCampaignParams = {}): Campaign {
  const strategy = db.getStrategy();
  const buyingMotivation = params.buyingMotivation || 'make_money';
  const ctaType = normalizeCtaType(params.ctaType);
  const theme = params.theme || (['modern-navy', 'garage-amber', 'precision-blueprint', 'emerald-minimal'][Math.floor(Math.random() * 4)] as SlideTheme);
  const scheduledTime = params.targetSlot || '11:45';
  const hasJoke = params.hasJoke ?? false;

  const tech = TRADE_TECHS[Math.floor(Math.random() * TRADE_TECHS.length)];
  const town = TRADE_TOWNS[Math.floor(Math.random() * TRADE_TOWNS.length)];
  const ticket = TRADE_TICKETS[Math.floor(Math.random() * TRADE_TICKETS.length)];

  const ctaSpec = getCtaCopy(ctaType, Math.floor(Math.random() * 4), strategy.demoPhoneNumber, strategy.websiteUrl);

  // Retrieve recent campaigns from memory to prevent repeating the same scenarios
  const recentMemory = db.getRecentPostMemory(8);
  const recentTitles = recentMemory.map((m) => m.title.toLowerCase());

  // 12 Authentic Garage Door Scenarios Covering Residential, Commercial, After-Hours, Hardware, and Marketing
  const SCENARIOS = [
    {
      id: 'torsion_spring_ladder',
      motivation: 'make_money',
      title: `${tech} Was Balanced 10ft Up on a Ladder When His Phone Rang`,
      jokeTitle: 'The Universal Law of Broken Torsion Springs',
      jokeS1Headline: 'The Universal Law of Broken Torsion Springs',
      jokeS1Body: 'They only snap at 6:45 AM on a Monday when the homeowner has an early flight, or 11:30 PM in a blizzard. Never at 2 PM on a slow Tuesday.',
      jokeS1Metric: { value: '6:45 AM', label: 'Monday Morning Bang' },
      s1Headline: `${tech} Was Balanced 10ft Up on a Ladder`,
      s1Body: 'Two winding bars in hand, high-tension spring half torqued, and the shop phone starts buzzing in his pocket.',
      s1Metric: { value: '10ft Up', label: 'Winding Bars in Hand' },
      s2Headline: `A Trapped Minivan in ${town}`,
      s2Body: `Homeowner heard a deafening bang in the garage. Vehicle is trapped, kids late for school, dials ${tech}’s shop.`,
      s2Bullets: [`Holding 30 quarter-turns on winding bars`, `Phone rings 5 times, vibrates in pocket, drops to voicemail`, `Homeowner doesn't leave a message—they tap the next listing`],
      s3Headline: 'Competitor Booked It in 90 Seconds',
      s3Body: "Homeowners with trapped vehicles don't wait for callbacks. They call down the Google map list.",
      s3Metric: { value: ticket, label: 'Lost Repair Opportunity' },
      s3Bullets: [`Competitor down the road answers on ring 2`, `Confirmed arrival window dispatched immediately`, `${tech} calls back 35 minutes later—job is already gone`],
      s4Headline: "More Google Ads Won't Fix an Empty Phone",
      s4Body: 'Spending money on Google Local Services Ads means nothing if the call intake bucket has a leak.',
      s4Bullets: [`Skilled techs are doing physical work with heavy tools in both hands`, `Full-time office dispatcher is too costly for a 2-3 truck shop`, `Voicemail is where high-ticket emergency repair jobs go to die`],
      s5Headline: 'Quiet 2-Ring AI Call Intake System',
      s5Body: 'An intelligent system answers on ring 2 with your company greeting and qualifies the repair.',
      s5Bullets: [`Identifies broken spring and confirms car trapped inside`, `Collects door dimensions (16x7) and street address`, `Dispatches instant SMS job card with audio summary to tech`],
      s6Headline: 'The Job Was Booked Before The Ladder Moved',
      s6Body: 'Finish torquing your set screws. Clean your hands. Your next high-margin ticket is already scheduled.',
      s6Metric: { value: '0', label: 'Missed Repair Jobs' },
      s6Bullets: [`Zero phone tag while balancing on 10ft ladders`, `Customer felt immediate relief that a technician was confirmed`, `Revenue protected instead of handed to competitors`],
      liStory: `${tech} was balanced on a 10-foot ladder with two winding bars in hand when his phone buzzed in his pocket.\n\nOver in ${town}, a homeowner had just pressed their garage remote to leave for work and heard a deafening bang: a broken torsion spring. Their car was trapped inside.\n\n${tech} couldn't let go of the high-tension spring to answer. The call went to voicemail.\n\nBy 8:22 AM, the homeowner had already dialed the next company on Google. That was an estimated ${ticket} repair job—gone in 90 seconds.\n\nIf your technicians are doing the actual physical work, who is answering your incoming emergency calls?`,
      igStory: `${tech} was halfway through winding a high-tension spring when his phone started ringing. 📞\n\nSwipe ➡️ to see what happened next—and why a 3-minute missed call cost his garage door business a ${ticket} ticket.`,
    },
    {
      id: 'after_hours_sensor',
      motivation: 'reduce_pain',
      title: "It's 11:07 P.M. A Homeowner’s Garage Door Won’t Close",
      jokeTitle: 'Things That Always Happen at 11:47 P.M.',
      jokeS1Headline: 'Things That Always Happen at 11:47 P.M.',
      jokeS1Body: 'LiftMaster logic boards going on strike, safety eyes misaligning, and homeowners frantic that their garage door won’t close.',
      jokeS1Metric: { value: '11:47 PM', label: 'Sunday Logic Board Strike' },
      s1Headline: "It’s 11:07 P.M. The Door Won’t Close.",
      s1Body: 'Your phone buzzes on the nightstand. You’ve been asleep for 45 minutes after a 10-hour day hanging doors in heat.',
      s1Metric: { value: '11:07 PM', label: 'Bedside Emergency Ring' },
      s2Headline: 'Answer Half-Asleep Or Lose The Job?',
      s2Body: `A homeowner in ${town} returns from the airport. Door stopped 3ft off the ground, leaving tools and house exposed.`,
      s2Bullets: [`If you don't answer, they dial 3 competitors until someone picks up`, `If you answer, you might wake your spouse just for basic sensor advice`, `Caught between family sleep and emergency revenue`],
      s3Headline: 'The 24/7 On-Call Exhaustion Trap',
      s3Body: 'Being on-call around the clock means you never leave work. Even dinner is shadowed by the next ring.',
      s3Metric: { value: '24/7', label: 'Never Switching Off' },
      s3Bullets: [`Interrupted sleep leads to slower technician work tomorrow`, `Non-urgent inquiries wake you up for routine annual tune-ups`, `Traditional answering services don't understand garage door safety sensors`],
      s4Headline: 'Intelligent Triage Is The Missing Link',
      s4Body: 'Not every late-night call requires a truck roll. But every caller needs immediate reassurance.',
      s4Bullets: [`Simple sensor blockage = guided troubleshooting saves everyone time`, `Car trapped or broken cable = qualified as high-priority emergency`, `Clear emergency dispatch rates quoted upfront before waking anyone`],
      s5Headline: 'Automated 2-Ring Night Triage Workflow',
      s5Body: 'Answers immediately in a calm tone, verifies sensor lights, and follows your exact after-hours rules.',
      s5Bullets: [`Asks: "Are both photo-eye lights solid green and amber?"`, `If genuinely broken: collects address and explains emergency fee`, `Only alerts on-call tech if customer approves and it's a real truck roll`],
      s6Headline: 'Sleep Through The Night With Zero Missed Jobs',
      s6Body: 'Wake up to organized jobs, qualified customer notes, and uninterrupted sleep.',
      s6Metric: { value: '100%', label: 'Night Calls Triaged' },
      s6Bullets: [`No midnight wakeups for routine questions`, `Real high-ticket emergencies dispatched with confirmed approval`, `Your family gets their quiet evenings back`],
      liStory: `It's 11:07 PM. You've just fallen asleep after a grueling 10-hour day hanging doors.\n\nYour bedside phone buzzes. A homeowner in ${town} is frantic because their garage door reversed and stopped 3 feet open, leaving their home exposed.\n\nYou pick up half-asleep, heart racing, only to discover the homeowner accidentally kicked a photo-eye sensor out of alignment.\n\nThis is the hidden tax of running a garage door shop: you either answer everything yourself and burn out, or you turn your phone off and risk losing high-margin emergency jobs.\n\nHere is how smart call handling triages midnight calls: checking simple sensor issues first, quoting after-hours policies, and alerting your technician only when a real truck roll is required.`,
      igStory: `11:07 PM. Your phone rings. Do you answer half-asleep or let it go to voicemail? 🌙\n\nSwipe ➡️ to see how top garage door operators triage late-night calls without sacrificing sleep or family time.`,
    },
    {
      id: 'owner_freedom_notepad',
      motivation: 'gain_time',
      title: 'If You Got Two Hours a Day Back, What Would You Do With Them?',
      jokeTitle: 'Contractor Character Building 101',
      jokeS1Headline: 'Contractor Character Building 101',
      jokeS1Body: 'Nothing builds contractor character quite like holding 32 quarter-turns on a winding bar while your phone rings 5 times in your pocket.',
      jokeS1Metric: { value: '32 Turns', label: 'Winding Bar Character' },
      s1Headline: 'If You Got Two Hours a Day Back...',
      s1Body: 'What would you do with them? Spend dinner with family? Work on bigger installs? Or finally take a real weekend off?',
      s1Metric: { value: '2 Hours', label: 'Average Daily Phone Tag' },
      s2Headline: `The 5:30 P.M. Truck Notepad Routine in ${town}`,
      s2Body: `You pack your tools, sit in your truck, and see 8 missed calls and 5 voicemails.`,
      s2Bullets: [`Start dialing callbacks while dinner gets cold at home`, `Caller 1: "We already found someone else who could come today."`, `Caller 2: Leaves no voicemail, never answers again`, `Spend 90 minutes playing phone tag for 1 booked estimate`],
      s3Headline: 'The Hidden Voicemail Tax on Your Life',
      s3Body: "You didn't start a garage door business to become an answering service. But the phone controls your entire day.",
      s3Metric: { value: '70%+', label: 'Leads Booked Elsewhere' },
      s3Bullets: [`Emergency customers don't wait 3 hours for a callback`, `Dinner with your kids gets interrupted by dead-end callbacks`, `Office staff is overwhelmed juggling messy handwritten notes`],
      s4Headline: "Routine Call Intake Doesn't Need You On The Phone",
      s4Body: "Qualifying an 8x7 spring vs LiftMaster gear replacement doesn't require the owner's personal voice every time.",
      s4Bullets: [`Every caller gets immediate live conversational intake`, `Door dimensions, symptoms, address, and urgency are logged cleanly`, `Appointments are drafted directly according to technician availability`],
      s5Headline: 'Answering on Ring 2 With Full Job Specs',
      s5Body: 'A specialized garage door voice system collects customer issue, door specs, and contact details.',
      s5Bullets: [`Understands garage door terminology (torsion springs, off-track drums, gear kits)`, `Confirms customer address and service window transparently`, `Pings your phone with a 15-second audio summary and job card`],
      s6Headline: 'Walk Through The Front Door at 5:30 P.M.',
      s6Body: 'Put your keys on the counter. Have dinner without looking at your screen every 3 minutes. Your jobs are booked.',
      s6Metric: { value: '0 Voicemails', label: 'Waiting at 5:30 PM' },
      s6Bullets: [`No 2-hour phone tag sessions every evening`, `Jobs booked into your calendar while you were driving`, `Peace of mind that no paying lead was left behind`],
      liStory: `Ask most garage door business owners why they started their own company, and they will say the same thing: freedom.\n\nYet by 5:30 PM, after driving 120 miles and completing 4 torsion spring replacements, the owner sits in their truck in ${town} with 8 voicemails on their phone.\n\nNext comes 90 minutes of phone tag:\n"Hey, this is ${tech} returning your call about the garage door..."\n"Oh, thanks ${tech}, but we already got someone out here 3 hours ago."\n\nYou missed dinner with your kids, and you still lost the job.\n\nIf you got two hours a day back, what would you do with them?`,
      igStory: `If you got two hours a day back, what would you do with them? ⏳\n\nSwipe ➡️ to see how top garage door owners eliminated evening voicemail tag and got their family dinners back.`,
    },
    {
      id: 'google_lsa_highway',
      motivation: 'reduce_waste',
      title: 'You Paid $65 for The Google Lead. Who Answered The Phone?',
      jokeTitle: 'Homeowner Explanations at 10 P.M.',
      jokeS1Headline: 'Homeowner Explanations at 10 P.M.',
      jokeS1Body: '“I swear the door just stopped working on its own!” Meanwhile panel 1 has a fresh dent the exact shape of an F-150 bumper.',
      jokeS1Metric: { value: '$65 Cost', label: 'Per Google Lead Click' },
      s1Headline: 'You Paid $65 for The Google Lead. Who Answered?',
      s1Body: 'You spend $1,800 a month on Google Local Services Ads and SEO. A qualified lead comes in at 3:15 PM.',
      s1Metric: { value: '$65 Lead', label: 'Paid Google Click' },
      s2Headline: `Driving 65 MPH on The Freeway in ${town}`,
      s2Body: 'Your lead alert dings while your technician is driving between service calls with impact tools rattling in the back.',
      s2Bullets: [`Safety rules prevent answering while navigating highway traffic`, `Phone rings 5 times and goes to generic voicemail`, `Google still charges your card $65 for the connected lead`],
      s3Headline: `Paying For Your Competitor’s ${ticket} Spring Job`,
      s3Body: "The homeowner doesn't leave a message. They click back and tap the next contractor on Google.",
      s3Metric: { value: ticket, label: 'Handed to Competitor' },
      s3Bullets: [`You paid Google $65 for the phone click`, `Competitor picks up and books the ${ticket} spring replacement`, `Your effective customer acquisition cost doubles`],
      s4Headline: "Ad Spend Doesn’t Fix An Unanswered Phone",
      s4Body: 'Pumping more money into advertising with a leaky call intake bucket just accelerates wasted budget.',
      s4Bullets: [`Step 1: Pay for lead (Easy)`, `Step 2: Answer within 2 rings & qualify (Where 60% of companies fail)`, `Step 3: Book the appointment before they call another business`],
      s5Headline: 'Instant 2-Ring Call Capture & Qualification',
      s5Body: 'Calls are answered on ring 2 by an intelligent system trained specifically on garage door repair dispatching.',
      s5Bullets: [`Greets with your company name and identifies urgency immediately`, `Collects customer address, door size, and opener brand`, `Dispatches SMS alert directly to tech or office with full transcript`],
      s6Headline: 'Every Ad Dollar Captured as A Confirmed Booking',
      s6Body: 'Stop lighting advertising budget on fire. Turn the calls you are already paying for into confirmed truck rolls.',
      s6Metric: { value: '100%', label: 'Paid Lead Pickup' },
      s6Bullets: [`No missed calls while driving between service appointments`, `Maximize the return on your Google LSA and SEO spend`, `Higher closing rates on emergency inquiries`],
      liStory: `Here is a math problem every garage door business owner knows too well:\n\nYou spend $1,800 a month on Google Local Services Ads and SEO.\n\nA homeowner's torsion spring snaps at 3:15 PM in ${town}. They tap your ad. Google charges your account $65 for the qualified phone lead.\n\nYour technician is driving on the freeway with an impact wrench rattling in the back. He can't safely answer.\n\nThe phone rings 5 times, hits voicemail, and the homeowner clicks back to the next company on the list.\n\nYou just paid $65 to give your competitor a ${ticket} spring replacement.`,
      igStory: `You paid $65 for the lead. Who answered the phone? 💸\n\nSwipe ➡️ to see why buying more ads won't fix a missed call problem—and how top garage door companies protect their marketing ROI.`,
    },
    {
      id: 'stripped_nylon_gear',
      motivation: 'make_money',
      title: 'The Motor Is Humming, But The Garage Door Won’t Budge',
      jokeTitle: 'The White Plastic Snowfall Mystery',
      jokeS1Headline: 'The White Plastic Snowfall Inside The Opener',
      jokeS1Body: 'Pop the cover of a 14-year-old LiftMaster and behold: an inch of pure white nylon shavings from a stripped drive gear.',
      jokeS1Metric: { value: '14 Years', label: 'Original Nylon Gear Life' },
      s1Headline: 'The Motor Is Humming, But The Chain Stays Still',
      s1Body: `Homeowner in ${town} presses the wall button. Opener motor hums loudly, but the chain trolley doesn't move an inch.`,
      s1Metric: { value: '$290+', label: 'Gear Kit or Opener Ticket' },
      s2Headline: 'Diagnosing The Classic Stripped Drive Gear',
      s2Body: `The main helical drive gear gave out. Homeowner is looking for an honest technician, not a corporate sales pitch.`,
      s2Bullets: [`Customer thinks the entire motor burned out and fears a $900 replacement`, `An honest tech offers gear replacement ($240) or belt-drive upgrade ($580)`, `They call your shop at 10:15 AM to verify pricing and availability`],
      s3Headline: 'The 3-Minute Delay That Lost The Ticket',
      s3Body: 'You were up on an extension ladder replacing a bent bottom bracket. The phone went to voicemail.',
      s3Metric: { value: ticket, label: 'Lost Repair & Upgrade' },
      s3Bullets: [`Customer doesn't leave a message—assumes the shop is closed`, `Calls second listing who picks up and quotes immediate afternoon dispatch`, `Lost opportunity to upsell a modern WiFi battery-backup opener`],
      s4Headline: 'Why Hardware Questions Demand Instant Live Answers',
      s4Body: 'Homeowners calling about motor noises want to know if their door is safe to operate manually.',
      s4Bullets: [`They need immediate instructions: pull the red emergency release cord`, `They want to know if a technician has gear kits on the truck today`, `Speed of reassurance wins 85% of repair estimates on the spot`],
      s5Headline: 'AI Tech Qualification That Speaks Garage Door Parts',
      s5Body: 'The AI understands the difference between a stripped helical gear, a dead capacitor, and broken teeth.',
      s5Bullets: [`Collects opener brand (LiftMaster 1/2 HP, Genie screw drive, Chamberlain)`, `Confirms whether red emergency cord has been pulled`, `Sends instant qualified lead ticket with motor model to tech`],
      s6Headline: 'Booked Repair With Correct Truck Inventory Ready',
      s6Body: 'Roll up with the exact drive gear kit or replacement opener box ready to install.',
      s6Metric: { value: '1 Trip', label: 'First-Visit Completion' },
      s6Bullets: [`Zero wasted diagnosis trips without parts`, `Customer amazed by prompt, knowledgeable intake`, `High margin ticket secured cleanly`],
      liStory: `Homeowners in ${town} press their garage wall button, hear the motor hum, but the chain doesn't move.\n\nInside the opener cover, the original white nylon gear has stripped into a pile of plastic dust after 12 years of service.\n\nThey call your shop at 10:15 AM to ask: "Can this be repaired today, or do I need a new opener?"\n\nIf you're under a door balancing a torsion tube, who answers that question? If nobody answers in 2 rings, they dial the competitor who immediately explains their service fee and books the 1:00 PM slot.\n\nThat's a $320 gear kit replacement or a $580 belt-drive upgrade lost in 90 seconds.`,
      igStory: `Motor humming but the chain won't move? ⚙️\n\nSwipe ➡️ to see why this classic LiftMaster stripped gear call was won by the shop that answered on Ring 2.`,
    },
    {
      id: 'commercial_warehouse_bay',
      motivation: 'make_money',
      title: 'Commercial Bay Door Jammed at 4 Feet: Distribution Trucks Backed Up',
      jokeTitle: 'Forklifts vs Commercial Sectional Doors',
      jokeS1Headline: 'Forklifts Have An Uncanny Attraction to Sectionals',
      jokeS1Body: 'No forklift operator in history has ever admitted to clipping the bottom rail. “The door just popped out of the track on its own, boss!”',
      jokeS1Metric: { value: '14x14 Bay', label: 'Commercial Sectional Door' },
      s1Headline: 'Commercial Bay Door Stuck Halfway Open',
      s1Body: `A warehouse in ${town} has 3 delivery trucks waiting. Heavy 14x14 commercial door jumped its cable and jammed.`,
      s1Metric: { value: '$850+', label: 'Commercial Emergency Ticket' },
      s2Headline: 'The Urgency of Commercial Loading Docks',
      s2Body: 'When an industrial dock door is down, logistics stop. Every minute costs the facility hundreds of dollars.',
      s2Bullets: [`Facility manager needs emergency service on site within 2 hours`, `Willing to pay premium emergency commercial dispatch rates without hesitation`, `Dials local garage door contractors for immediate confirmation`],
      s3Headline: 'The $850 Commercial Ticket That Slipped Away',
      s3Body: "Commercial accounts don't wait for voicemails. They have delivery schedules to maintain.",
      s3Metric: { value: '$850', label: 'Commercial Job Lost' },
      s3Bullets: [`Call hits your voicemail while you're packing tools across town`, `Warehouse manager immediately calls the next commercial contractor on Google`, `Competitor answers on Ring 2, confirms 1-hour ETA, and secures ongoing maintenance account`],
      s4Headline: 'Commercial Dispatch Requires Decisive Intake',
      s4Body: 'Commercial clients want to know you carry commercial winding bars, 1-inch solid shafts, and cable pullers.',
      s4Bullets: [`Collects commercial door dimensions (12x14, 14x14, rolling steel vs sectional)`, `Confirms jackshaft operator specs and lock-out status`, `Quotes standard commercial portal-to-portal fee upfront`],
      s5Headline: 'Automated Commercial Urgent Triage Route',
      s5Body: 'Detects commercial keywords and immediately flags high-priority dispatch.',
      s5Bullets: [`Asks: "Is this a commercial loading dock or residential property?"`, `Captures purchase order number, site contact, and gate code`, `Sends priority text dispatch alert with emergency badge to owner`],
      s6Headline: 'High-Ticket Commercial Client Captured For Life',
      s6Body: 'Save their distribution operations, get paid premium emergency rates, and win the 10-bay preventive maintenance contract.',
      s6Metric: { value: '$3,500/yr', label: 'Annual Account Value' },
      s6Bullets: [`Commercial client impressed by instantaneous professional intake`, `Never miss high-ticket industrial jobs while working residential calls`, `Substantially higher margins than standard spring repairs`],
      liStory: `At 1:45 PM, a commercial logistics facility in ${town} has a 14x14 sectional door jump cable and bind at the header. Two freight trucks are idling in the parking lot unable to unload.\n\nThe facility manager dials local overhead door companies with one urgent question: "Can you get a truck roll here within 90 minutes?"\n\nIf that call goes to your voicemail while you're torquing a residential spring, that $850 emergency repair—and the 12-bay annual maintenance contract—is awarded to the first contractor who picks up on Ring 2.`,
      igStory: `Commercial warehouse bay door jammed with delivery trucks backed up? 🚚\n\nSwipe ➡️ to see how instant emergency call dispatch wins high-margin commercial accounts.`,
    },
    {
      id: 'f150_bumper_dent',
      motivation: 'make_money',
      title: 'He Swore He Put The Truck in Park: Panel 1 Bent Like a Taco',
      jokeTitle: 'The Accidental F-150 Bumper Tap',
      jokeS1Headline: '“I Barely Touched It With The Bumper, Honestly!”',
      jokeS1Body: 'Meanwhile panel 1 is folded 45 degrees, the vertical track is bowed 2 inches out, and the roller is wedged in the ceiling angle iron.',
      jokeS1Metric: { value: '45° Fold', label: 'Bumper Impact Angle' },
      s1Headline: 'Homeowner Backed Truck Into Garage Door',
      s1Body: `Distracted morning commute in ${town}. F-150 backed into bottom panel before door fully opened. Door stuck crooked.`,
      s1Metric: { value: '$650+', label: 'Section Replace / Door Job' },
      s2Headline: 'Panic: Vehicle Trapped and House Exposed',
      s2Body: 'The door cannot close. The homeowner cannot get to work. Their garage tools and house are wide open.',
      s2Bullets: [`Panic level 10: Homeowner tried pulling the release cord and the door jammed worse`, `Requires section replacement or full 16x7 replacement door install`, `Customer dials the top 3 contractors on Google immediately`],
      s3Headline: 'Voicemail While The Customer Panics',
      s3Body: 'When an emergency customer is standing next to a folded garage door, they do not leave voicemail.',
      s3Metric: { value: ticket, label: 'Emergency Ticket Lost' },
      s3Bullets: [`Customer dials your shop, hears a standard voicemail prompt, and immediately hangs up`, `Next contractor answers calmly on Ring 2 and tells them not to touch the springs`, `Competitor books the $650 panel replacement and secures the customer`],
      s4Headline: 'Safety Reassurance Is What Closes The Call',
      s4Body: 'Panicked callers need two things: safety instructions and an arrival window.',
      s4Bullets: [`Warn customer: NEVER touch red bottom bracket bolts under tension`, `Provide immediate reassurance that a technician can secure the opening today`, `Eliminates price shopping instantly by providing safety confidence`],
      s5Headline: 'Intelligent Damage Intake & Safety Instructions',
      s5Body: 'The AI gathers door model, section height (21" vs 24"), and gives critical safety guidance.',
      s5Bullets: [`Advises customer to step back from bowed tracks and loose cables`, `Captures door color, brand (Clopay, Amarr, Wayne Dalton), and window inserts`, `Dispatches instant job ticket with damage details to tech`],
      s6Headline: 'From Panic to Five-Star Review & Big Ticket',
      s6Body: 'Arrive on site, safely secure or replace the damaged sections, and earn a customer for life.',
      s6Metric: { value: '5 Stars', label: 'Customer Relief Rating' },
      s6Bullets: [`Customer grateful for rapid, professional response`, `High-margin section replacement or full door upgrade secured`, `Zero lost calls during busy mornings`],
      liStory: `A homeowner in ${town} put their pickup in reverse at 7:15 AM before their garage door cleared the header. Result: bottom panel folded like a taco, roller wedged tight in the track radius, and their vehicle stuck half in, half out.\n\nThey dial your company with adrenaline pumping.\n\nIf that call hits voicemail, they won't leave a message. They will immediately call the next contractor who answers, gives them clear safety instructions, and promises a 9:00 AM truck roll.\n\nThat's how a $650 panel replacement or a $1,800 full door replacement gets handed straight to your competitor.`,
      igStory: `He swore he put the truck in park... 🛻\n\nSwipe ➡️ to see how fast call response turns a morning driveway accident into a confirmed high-ticket repair job.`,
    },
    {
      id: 'frozen_slab_seal',
      motivation: 'make_money',
      title: '14° Below Zero: Bottom Seal Frozen Solid to Concrete Slab',
      jokeTitle: 'Winter Freeze vs Garage Door Openers',
      jokeS1Headline: 'When Rubber Meets Sub-Zero Wet Concrete',
      jokeS1Body: 'The bottom seal freezes to the concrete overnight. The homeowner presses the wall button. The 3/4 HP motor tries its best... and tears the top bracket clean off.',
      jokeS1Metric: { value: '14° Below', label: 'Overnight Freeze Temp' },
      s1Headline: 'Bottom Seal Frozen to Slab, Top Bracket Ripped',
      s1Body: `Heavy freeze in ${town}. Customer hit opener button, top panel strut buckled, and trolley bracket ripped off the door.`,
      s1Metric: { value: '$380+', label: 'Cold Weather Ticket' },
      s2Headline: 'The Morning Freeze Call Avalanche',
      s2Body: 'On the first sub-zero morning of winter, every garage door in town with a worn seal or weak spring fails simultaneously.',
      s2Bullets: [`Call volume jumps 400% in a 2-hour window from 6:30 AM to 8:30 AM`, `Technicians are already on the road dealing with icy driveways and stiff springs`, `Phones ring non-stop at the shop`],
      s3Headline: 'The Cold Weather Lead Drain',
      s3Body: 'When call volume spikes 4x, manual phone handling collapses. Half your callers hear busy signals or voicemail.',
      s3Metric: { value: '$1,200+', label: 'Morning Calls Dropped' },
      s3Bullets: [`3 potential customers call while you're on the line with 1`, `Callers with cars trapped in frozen garages cannot wait`, `Hundreds of dollars in high-margin cold weather repair tickets vanish to competitors`],
      s4Headline: 'Infinite Call Capacity During Weather Spikes',
      s4Body: 'Weather events create the highest revenue days of the year—if your phone system can scale.',
      s4Bullets: [`Answering multiple simultaneous callers with zero busy signals`, `Qualifying bracket tears, snapped cold-embrittled springs, and frozen tracks`, `Filling your technician routes in tight geographic clusters`],
      s5Headline: 'Simultaneous Multi-Line Cold Weather Intake',
      s5Body: 'Handles 5 emergency callers at the exact same minute without missing a single beat.',
      s5Bullets: [`Identifies top bracket tear vs broken spring`, `Gathers address in ${town} to cluster with existing morning routes`, `Confirms customer is home and ready for dispatched technician`],
      s6Headline: 'Record Revenue Day With Zero Technician Stress',
      s6Body: 'Your technicians follow an optimized route of confirmed high-ticket repairs while competitors drown in missed voicemails.',
      s6Metric: { value: '100%', label: 'Severe Weather Pickup' },
      s6Bullets: [`Every frozen door caller answered immediately`, `Technicians work high-density routes without phone distraction`, `Maximum revenue harvested from extreme weather events`],
      liStory: `On the first sub-zero morning of winter in ${town}, call volume jumps 400%. Bottom rubber seals freeze solid to concrete slabs, homeowners hit opener buttons, and 3/4 HP openers rip top brackets clean off sectional doors.\n\nIf you're answering phones yourself while navigating icy roads, you can only handle one caller at a time. The other 4 callers hear a busy signal and immediately dial competitors down the street.\n\nScalable 2-ring call handling answers all 4 simultaneous callers, qualifies the damage, and packs your schedule with high-margin cold weather tickets.`,
      igStory: `14° below zero and the bottom seal froze solid to the slab. ❄️\n\nSwipe ➡️ to see how top shops capture every single emergency caller during extreme weather spikes.`,
    },
  ];

  // Pick a scenario that hasn't been used in recent memory
  const availableScenarios = SCENARIOS.filter((s) => !recentTitles.some((rt) => rt.includes(s.title.toLowerCase().slice(0, 20))));
  const chosenScenario = availableScenarios.length > 0
    ? availableScenarios[Math.floor(Math.random() * availableScenarios.length)]
    : SCENARIOS[Math.floor(Math.random() * SCENARIOS.length)];

  const title = chosenScenario.title;
  const s1Headline = hasJoke ? chosenScenario.jokeS1Headline : chosenScenario.s1Headline;
  const s1Body = hasJoke ? chosenScenario.jokeS1Body : chosenScenario.s1Body;
  const s1Label = hasJoke ? 'TRADE HUMOR' : 'FIELD REALITY';
  const s1Metric = hasJoke ? chosenScenario.jokeS1Metric : chosenScenario.s1Metric;

  const s2Headline = chosenScenario.s2Headline;
  const s2Body = chosenScenario.s2Body;
  const s2Bullets = chosenScenario.s2Bullets;

  const s3Headline = chosenScenario.s3Headline;
  const s3Body = chosenScenario.s3Body;
  const s3Metric = chosenScenario.s3Metric;
  const s3Bullets = chosenScenario.s3Bullets;

  const s4Headline = chosenScenario.s4Headline;
  const s4Body = chosenScenario.s4Body;
  const s4Bullets = chosenScenario.s4Bullets;

  const s5Headline = chosenScenario.s5Headline;
  const s5Body = chosenScenario.s5Body;
  const s5Bullets = chosenScenario.s5Bullets;

  const s6Headline = chosenScenario.s6Headline;
  const s6Body = chosenScenario.s6Body;
  const s6Metric = chosenScenario.s6Metric;
  const s6Bullets = chosenScenario.s6Bullets;

  const liStory = chosenScenario.liStory;
  const igStory = chosenScenario.igStory;

  // LinkedIn gets DIRECT clickable links in post commentary!
  const linkedinCaption = `${liStory}${ctaSpec.linkedinCta}\n\n#GarageDoorRepair #TradeContractors #FieldService #ContractorLife #SmallBusinessOps`;
  // Instagram gets bio or DM keywords!
  const instagramCaption = `${igStory}${ctaSpec.instagramCta}\n\n#garagedoor #garagedoorrepair #contractorlife #fieldservice #smallbizowner`;

  const slides = [
    {
      slideNumber: 1,
      headline: cleanHeadlinePrefixes(s1Headline),
      bodyText: s1Body,
      supportingLabel: s1Label,
      layoutType: 'hook_title' as const,
      icon: 'wrench',
      highlightMetric: s1Metric,
      bulletPoints: [],
    },
    {
      slideNumber: 2,
      headline: cleanHeadlinePrefixes(s2Headline),
      bodyText: s2Body,
      supportingLabel: 'EMERGENCY DISPATCH',
      layoutType: 'problem_stat' as const,
      icon: 'alert-triangle',
      bulletPoints: s2Bullets,
    },
    {
      slideNumber: 3,
      headline: cleanHeadlinePrefixes(s3Headline),
      bodyText: s3Body,
      supportingLabel: 'REVENUE LEAK',
      layoutType: 'breakdown_list' as const,
      icon: 'phone-missed',
      highlightMetric: s3Metric,
      bulletPoints: s3Bullets,
    },
    {
      slideNumber: 4,
      headline: cleanHeadlinePrefixes(s4Headline),
      bodyText: s4Body,
      supportingLabel: 'CONTRACTOR MATH',
      layoutType: 'solution_feature' as const,
      icon: 'trending-up',
      bulletPoints: s4Bullets,
    },
    {
      slideNumber: 5,
      headline: cleanHeadlinePrefixes(s5Headline),
      bodyText: s5Body,
      supportingLabel: 'AI CALL INTAKE',
      layoutType: 'call_flow' as const,
      icon: 'bot',
      bulletPoints: s5Bullets,
    },
    {
      slideNumber: 6,
      headline: cleanHeadlinePrefixes(s6Headline),
      bodyText: s6Body,
      supportingLabel: 'OWNER FREEDOM',
      layoutType: 'metrics_grid' as const,
      icon: 'shield-check',
      highlightMetric: s6Metric,
      bulletPoints: s6Bullets,
    },
    {
      slideNumber: 7,
      headline: ctaSpec.slideHeadline,
      bodyText: ctaSpec.slideBody,
      supportingLabel: 'TAKE ACTION',
      layoutType: 'cta_action' as const,
      icon: ctaType === 'bio_calculator' ? 'dollar-sign' : ctaType === 'bio_voice_agent' ? 'phone-call' : ctaType === 'bio_hub' ? 'link' : 'message-square',
      highlightMetric: ctaSpec.slideMetric,
      ctaUrl: ctaType === 'bio_calculator' ? CALCULATOR_URL : undefined,
      bulletPoints: [
        'No high-pressure sales pitch. Just honest trade call triage.',
        'Review how many emergency calls your shop might be missing.',
        'Find out how a 2-week pilot works on your live phone line.',
      ],
    },
  ];

  const campaignId = `camp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

  const campaign: Campaign = {
    id: campaignId,
    title,
    targetAudience: strategy.targetAudience,
    pillarId: params.pillarId || 'missed-calls',
    buyingMotivation,
    ctaType,
    objective: 'Address garage door business operations and revenue loss',
    contentAngleExplanation: 'Authentic trade contractor scene illustrating call intake and revenue protection',
    theme,
    scheduledTime,
    slides,
    platforms: {
      linkedin: {
        enabled: true,
        caption: linkedinCaption,
        hashtags: ['#GarageDoorRepair', '#TradeContractors', '#FieldService'],
        format: 'portrait_4_5',
        status: 'draft',
        retryCount: 0,
      },
      instagram: {
        enabled: true,
        caption: instagramCaption,
        hashtags: ['#garagedoorrepair', '#garagedoors', '#contractorlife'],
        format: 'portrait_4_5',
        status: 'draft',
        retryCount: 0,
      },
    },
    renderedAssets: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  db.saveCampaign(campaign);

  db.addLog({
    campaignId: campaign.id,
    campaignTitle: campaign.title,
    platform: 'linkedin',
    action: 'scheduled_trigger',
    status: 'success',
    message: `Generated 7-slide campaign [Motivation: ${buyingMotivation}, CTA: ${ctaType}] via autonomous trade campaign engine.`,
  });

  return campaign;
}

export async function generateSingleCampaign(params: GenerateCampaignParams = {}): Promise<Campaign> {
  const strategy = db.getStrategy();
  const usage = db.getUsage();

  // If Gemini quota is known to be exhausted today, or daily cap reached, or key missing:
  // Immediately use the high-converting autonomous trade campaign engine.
  if (db.isGeminiQuotaExhausted() || usage.todayGeminiRequests >= usage.maxDailyGeminiRequests || !process.env.GEMINI_API_KEY) {
    console.log(`[Campaign Generator] Gemini quota limit active or key not set. Using autonomous trade campaign engine for slot ${params.targetSlot || '11:45'}...`);
    return generateCampaignOfflineFallback(params);
  }

  const selectedPillar = strategy.customPillars.find((p) => p.id === params.pillarId) || strategy.customPillars[0];
  const theme: SlideTheme = params.theme || (['modern-navy', 'garage-amber', 'precision-blueprint', 'emerald-minimal'][Math.floor(Math.random() * 4)] as SlideTheme);
  const scheduledTime = params.targetSlot || '11:45';
  const buyingMotivation: BuyingMotivation = params.buyingMotivation || 'make_money';
  const ctaType: CtaType = normalizeCtaType(params.ctaType);

  const motivationGuidance = {
    make_money: 'Focus on a believable scenario where an unanswered enquiry becomes a lost repair, replacement, or install job (e.g. homeowner calls at 2:14 PM with car trapped by broken spring; tech cannot answer; customer calls competitor).',
    reduce_pain: 'Show the real emotional and physical burden of running a garage door business: 11 PM emergency calls, Sunday dinner interrupted by stuck door, tech returning to unanswered calls. Relatable, never shaming.',
    gain_time: 'Focus on owner personal freedom: finishing repairs without checking phone every 4 minutes, family dinners uninterrupted, taking a weekend off. Use recurring theme: "If you got two hours a day back, what would you do with them?"',
    reduce_waste: 'Discuss the cost of paying $65+ for Google LSA / SEO clicks only to miss the inbound call while driving. Show that generating leads means nothing if call handling has a leak.',
  }[buyingMotivation];

  const ctaSpec = getCtaCopy(ctaType, Math.floor(Math.random() * 4), strategy.demoPhoneNumber, strategy.websiteUrl);

  const normalized = normalizeCtaType(ctaType);
  const ctaGuidance = `
*** MANDATORY PLATFORM-SPECIFIC CALL TO ACTION INSTRUCTIONS ***
1. LINKEDIN POST COMMENTARY:
   - LinkedIn SUPPORTS direct clickable URLs inside post captions!
   - You MUST include the DIRECT CLICKABLE URL directly in the LinkedIn post commentary:
     ${normalized === 'bio_calculator' ? `* Direct link to calculator: ${CALCULATOR_URL}` : normalized === 'bio_voice_agent' ? `* Direct link to live AI voice demo: ${strategy.websiteUrl} (or contractor test line: ${strategy.demoPhoneNumber})` : normalized === 'bio_hub' ? `* Direct link to calculator (${CALCULATOR_URL}) and voice agent (${strategy.websiteUrl})` : `* Direct DM instruction ("CALC" or "VOICE") + direct calculator URL (${CALCULATOR_URL})`}
   - NEVER tell LinkedIn readers to "go to bio" or "tap link in bio". Direct links work natively on LinkedIn!

2. INSTAGRAM CAPTION:
   - Instagram does NOT support clickable links in post captions.
   - For Instagram, ALWAYS instruct readers to ${normalized === 'dm_calc_or_voice' ? 'send a DM with "CALC" or "VOICE"' : 'tap the link in our bio'}!
   - Slide 7 MUST clearly feature ${normalized === 'dm_calc_or_voice' ? '"DM \'CALC\' OR \'VOICE\'"' : '"LINK IN BIO"'} as the action step.`;

  const hasJoke = params.hasJoke ?? false;

  const jokeGuidance = hasJoke
    ? `
*** SPECIAL REQUIREMENT: RELATABLE GARAGE DOOR TRADE CONTRACTOR HUMOR ***
- This post MUST open with a genuinely funny, relatable garage door trade joke or universal trade reality that every garage door business owner nods and laughs at!
- Slide 1: Deliver the relatable trade joke / scene.
- Slide 2: Deepen the trade humor with realistic shop/van/ladder moments.
- Slide 3: Hit the financial punchline: While you're chuckling or handling that ridiculous scenario with tools in both hands, your phone rings in your pocket. You can't answer. That missed call was a real $450 emergency replacement across town—and they called your competitor 90 seconds later.
- Slide 4: Business insight: Humor keeps contractors sane, but missed calls drain revenue.
- Slide 5: Practical solution: Quiet AI voice triage answers on ring 2, weeds out the tire kickers, captures the real job, and alerts the tech.
- Slide 6: Peace of mind: Real jobs captured, zero interrupted dinners, no evening phone tag.
- Slide 7: Flows directly into assigned CTA (${ctaType}).`
    : '';

  const learnedDirectives = db.getLearnedDirectives();
  const directivesGuidance = learnedDirectives.length > 0
    ? `
*** CONTINUOUS LEARNING ENGINE: EVOLUTIONARY RULES & CONTRACTOR PREFERENCES ***
The system learns continuously from real contractor ratings and critiques. You MUST strictly obey these accumulated directives:
${learnedDirectives.map((d, i) => `${i + 1}. ${d}`).join('\n')}`
    : '';

  const recentMemory = db.getRecentPostMemory(6);
  const memoryGuidance = recentMemory.length > 0
    ? `
*** NEGATIVE CONSTRAINT MEMORY (ANTI-REPETITION GUARDRAILS) ***
DO NOT REPEAT the angles, storylines, characters, or hooks from these recent campaigns:
${recentMemory.map((m) => `- "${m.title}" (Hook: "${m.headline}")`).join('\n')}
CRITICAL REQUIREMENT: Explore a FRESH, non-mundane trade scenario (e.g. stripped nylon opener gears, storm surge logic board replacement, frozen bottom seal tear-out, high-cycle commercial bay doors, homeowner backing bumper into panel 1, or Torquemaster conversions). Never recycle recent storylines.`
    : '';

  const systemInstruction = `You are a B2B marketing specialist who intimately understands the daily operational realities of running an independent garage door repair and installation company in the United States.

CORE POSITIONING:
- Focus on the garage door company's business problems, customers, revenue, dispatch operations, and the owner's personal life — NOT on generic "AI agency" buzzwords.
- The AI call system is the quiet operational solution behind the scenes, NOT the subject of every post.
- Ground every story in real garage door details: broken torsion springs, extension springs, snapped cables, damaged rollers, stuck doors halfway open, faulty LiftMaster/Genie openers, doors that won't close, emergency cars trapped, winding bars, 10ft ladders, noisy impact wrenches, and driving the service van.
- Fictional characters (e.g. Dave, Mike, Sarah) must be clearly illustrative scenes, never fake testimonials or manufactured case studies.
- Tone: Natural, direct, conversational American trade contractor English. Write for busy small-business owners, not tech enthusiasts.
- HONESTY RULE: Never fabricate or promise guaranteed recovered revenue, guaranteed bookings, or savings. Use honest phrasing like "could help", "find out", "see what", and "try the demo".

CRITICAL RULE REGARDING HEADLINES AND LABELS:
- Do NOT output meta labels, scene labels, or internal outline placeholders on the slides!
- FORBIDDEN HEADLINES: "The Real-Life Moment", "The Consequence", "The Business Insight", "The Practical Process Change", "The Practical Change", "The Owner's Outcome", "The Hook".
- FORBIDDEN SUPPORTING LABELS: "SCENE 01 // THE HOOK", "SCENE 02 // REALITY", "SCENE 03 // CONSEQUENCE", "SCENE 04 // INSIGHT", "SCENE 05 // THE PROCESS", "SCENE 06 // OUTCOME", "SCENE 07 // NEXT STEP", or anything starting with "SCENE".
- INSTEAD, write REAL trade headlines (e.g. "Dave Was Balanced 10ft Up on a Ladder", "A Trapped Minivan & A Snapped Spring", "She Didn't Leave a Voicemail", "Lead Gen Won't Fix an Empty Phone", "The 2-Ring Call Dispatch Workflow", "Zero Interrupted Sunday Dinners").
- For supportingLabel, use trade category badges: "FIELD REALITY", "EMERGENCY DISPATCH", "REVENUE LEAK", "CONTRACTOR MATH", "AI CALL INTAKE", "OWNER FREEDOM", "TAKE ACTION", or "TRADE HUMOR".

${directivesGuidance}
${memoryGuidance}

BUYING MOTIVATION FOR THIS POST:
${motivationGuidance}
${jokeGuidance}

SEVEN-SLIDE NARRATIVE STRUCTURE (EXACTLY 7 SLIDES):
- Slide 1: Bold hook headline & scene (or relatable trade joke if specified)
- Slide 2: Real-life job moment (on ladder, emergency car trapped, customer urgency)
- Slide 3: The consequence (customer dials competitor, dinner interrupted)
- Slide 4: The business insight (bottleneck is call-handling, not ad clicks)
- Slide 5: The practical change (answers on ring 2, collects door specs, alerts tech)
- Slide 6: The owner's outcome (jobs booked, zero phone tag, time with family)
- Slide 7: The call to action:
${ctaGuidance}
`;

  const prompt = `Generate a high-converting 7-slide B2B garage door business growth carousel.

Content Pillar: ${selectedPillar.title} (${selectedPillar.description})
Primary Buying Motivation: ${buyingMotivation}
Assigned CTA Type: ${ctaType}
${hasJoke ? 'INCLUDE RELATABLE GARAGE DOOR TRADE HUMOR AS INSTRUCTED.' : ''}
${params.customTopic ? `Specific Topic Angle: ${params.customTopic}` : ''}
${directivesGuidance}
${memoryGuidance}

You MUST return a JSON object with this EXACT structure:
{
  "title": "Campaign headline (focus on garage door problem, scene, or trade humor)",
  "targetAudience": "US Garage Door Repair and Installation Owners",
  "objective": "Primary marketing goal",
  "contentAngleExplanation": "1-2 sentence explanation of the trade scenario",
  "linkedinCaption": "Complete post caption with narrative, practical trade insight, and ending with the assigned CTA",
  "linkedinHashtags": ["#GarageDoorRepair", "#TradeContractors", "#FieldService"],
  "instagramCaption": "Punchy caption with emojis, swipe cues (Swipe ➡️), and ending with the assigned CTA",
  "instagramHashtags": ["#garagedoorrepair", "#garagedoors", "#contractorlife"],
  "slides": [
    {
      "slideNumber": 1,
      "headline": "${hasJoke ? 'The Universal Law of Broken Springs' : 'Dave Was Balanced 10ft Up on a Ladder'}",
      "bodyText": "1-2 punchy sentences describing the opening scene (max 25 words)",
      "supportingLabel": "${hasJoke ? 'TRADE HUMOR' : 'FIELD REALITY'}",
      "layoutType": "hook_title",
      "icon": "wrench",
      "visualInstruction": "Visual guidance for trade scene",
      "highlightMetric": { "value": "8:15 AM", "label": "Repair in progress" }
    },
    {
      "slideNumber": 2,
      "headline": "A Trapped Minivan & A Loud Gunshot Bang",
      "bodyText": "Details of the repair, dispatch, or customer situation",
      "supportingLabel": "EMERGENCY DISPATCH",
      "layoutType": "problem_stat",
      "icon": "alert-triangle",
      "bulletPoints": ["point 1", "point 2", "point 3"]
    },
    {
      "slideNumber": 3,
      "headline": "She Tapped The Competitor in 90 Seconds",
      "bodyText": "Customer calls competitor or dinner interrupted",
      "supportingLabel": "REVENUE LEAK",
      "layoutType": "breakdown_list",
      "icon": "phone-missed",
      "highlightMetric": { "value": "$350", "label": "Lost ticket opportunity" },
      "bulletPoints": ["point 1", "point 2"]
    },
    {
      "slideNumber": 4,
      "headline": "More Google Ads Won't Fix an Empty Phone",
      "bodyText": "Why more advertising doesn't fix a broken intake bucket",
      "supportingLabel": "CONTRACTOR MATH",
      "layoutType": "solution_feature",
      "icon": "trending-up",
      "bulletPoints": ["point 1", "point 2"]
    },
    {
      "slideNumber": 5,
      "headline": "The 2-Ring Dispatch & Triage System",
      "bodyText": "Answering on ring 2, collecting door specs, SMS alert to tech",
      "supportingLabel": "AI CALL INTAKE",
      "layoutType": "call_flow",
      "icon": "bot",
      "bulletPoints": ["Step 1", "Step 2", "Step 3"]
    },
    {
      "slideNumber": 6,
      "headline": "The Job Was Booked Before The Ladder Moved",
      "bodyText": "Recovered jobs, dinner with family, no evening phone tag",
      "supportingLabel": "OWNER FREEDOM",
      "layoutType": "metrics_grid",
      "icon": "shield-check",
      "highlightMetric": { "value": "0", "label": "Voicemails waiting at 5:30" },
      "bulletPoints": ["point 1", "point 2"]
    },
    {
      "slideNumber": 7,
      "headline": "${ctaSpec.slideHeadline}",
      "bodyText": "${ctaSpec.slideBody}",
      "supportingLabel": "TAKE ACTION",
      "layoutType": "cta_action",
      "icon": "${ctaType === 'bio_calculator' ? 'dollar-sign' : ctaType === 'bio_voice_agent' ? 'phone-call' : ctaType === 'bio_hub' ? 'link' : 'message-square'}",
      "highlightMetric": { "value": "${ctaSpec.slideMetric.value}", "label": "${ctaSpec.slideMetric.label}" }
    }
  ]
}`;

  let response;
  try {
    response = await retryWithBackoff(async () => {
      const ai = getAiClient();
      return await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction,
          temperature: 0.7,
          responseMimeType: 'application/json',
        },
      });
    });
  } catch (apiErr: unknown) {
    console.warn('[Campaign Generator] Gemini call failed, activating autonomous trade campaign engine:', apiErr);
    return generateCampaignOfflineFallback(params);
  }

  const jsonText = response.text?.trim() || '{}';
  let parsedData: any;
  try {
    parsedData = JSON.parse(jsonText);
  } catch (parseErr) {
    console.warn('Failed to parse Gemini response as JSON, activating autonomous trade campaign engine:', jsonText);
    return generateCampaignOfflineFallback(params);
  }

  db.recordGeminiCall(1400);

  const campaignId = `camp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

  // PROGRAMMATIC VALIDATION & ENFORCEMENT FOR ASSIGNED CTA IN CAPTIONS
  let linkedinCaption = parsedData.linkedinCaption || '';
  let instagramCaption = parsedData.instagramCaption || '';

  const normalizedCta = normalizeCtaType(ctaType);
  // Clean up any accidental "link in bio" mentions in LinkedIn copy
  linkedinCaption = linkedinCaption
    .replace(/(head over to|tap|check|go to) the link in (our|my) bio/gi, 'check the direct link below')
    .replace(/link in (our|my) bio/gi, 'link below');

  if (normalizedCta === 'bio_calculator') {
    if (!linkedinCaption.includes(CALCULATOR_URL)) {
      linkedinCaption += ctaSpec.linkedinCta;
    }
    if (!instagramCaption.toLowerCase().includes('bio')) {
      instagramCaption += ctaSpec.instagramCta;
    }
  } else if (normalizedCta === 'bio_voice_agent') {
    if (!linkedinCaption.includes('stepstoneai.agency') && !linkedinCaption.includes(strategy.demoPhoneNumber)) {
      linkedinCaption += ctaSpec.linkedinCta;
    }
    if (!instagramCaption.toLowerCase().includes('bio')) {
      instagramCaption += ctaSpec.instagramCta;
    }
  } else if (normalizedCta === 'bio_hub') {
    if (!linkedinCaption.includes(CALCULATOR_URL)) {
      linkedinCaption += ctaSpec.linkedinCta;
    }
    if (!instagramCaption.toLowerCase().includes('bio')) {
      instagramCaption += ctaSpec.instagramCta;
    }
  } else {
    // dm_calc_or_voice
    if (!linkedinCaption.toLowerCase().includes('dm') && !linkedinCaption.includes(CALCULATOR_URL)) {
      linkedinCaption += ctaSpec.linkedinCta;
    }
    if (!instagramCaption.toLowerCase().includes('dm')) {
      instagramCaption += ctaSpec.instagramCta;
    }
  }

  // Sanitize any accidental hype claims to adhere to honesty rule
  linkedinCaption = sanitizeHypeClaims(linkedinCaption);
  instagramCaption = sanitizeHypeClaims(instagramCaption);

  const slides = (parsedData.slides || []).slice(0, 7).map((s: any, idx: number) => {
    const slideNumber = idx + 1;
    const isSlide7 = slideNumber === 7;

    let headline = s.headline || `Slide ${slideNumber} Headline`;
    let bodyText = s.bodyText || '';
    let highlightMetric = s.highlightMetric ? { value: s.highlightMetric.value, label: s.highlightMetric.label } : undefined;
    let ctaUrl: string | undefined = undefined;

    if (isSlide7) {
      headline = ctaSpec.slideHeadline;
      bodyText = ctaSpec.slideBody;
      highlightMetric = ctaSpec.slideMetric;
      if (ctaType === 'bio_calculator') {
        ctaUrl = CALCULATOR_URL;
      }
    }

    const cleanLabel = cleanSlideMetaLabels(s.supportingLabel, slideNumber, hasJoke);
    const cleanHeadline = cleanHeadlinePrefixes(sanitizeHypeClaims(headline));

    return {
      slideNumber,
      headline: cleanHeadline,
      bodyText: sanitizeHypeClaims(bodyText),
      supportingLabel: cleanLabel,
      layoutType: s.layoutType || (idx === 0 ? 'hook_title' : isSlide7 ? 'cta_action' : 'solution_feature'),
      icon: s.icon || (isSlide7 ? (ctaType === 'bio_calculator' ? 'dollar-sign' : ctaType === 'bio_voice_agent' ? 'phone-call' : ctaType === 'bio_hub' ? 'link' : 'message-square') : 'check-circle'),
      visualInstruction: s.visualInstruction || '',
      bulletPoints: Array.isArray(s.bulletPoints) ? s.bulletPoints.map(sanitizeHypeClaims) : [],
      highlightMetric,
      ctaUrl,
    };
  });

  const campaign: Campaign = {
    id: campaignId,
    title: parsedData.title || `${selectedPillar.title} Campaign`,
    targetAudience: parsedData.targetAudience || strategy.targetAudience,
    pillarId: selectedPillar.id,
    buyingMotivation,
    ctaType,
    objective: parsedData.objective || 'Address garage door business operations and revenue loss',
    contentAngleExplanation: parsedData.contentAngleExplanation || selectedPillar.defaultAngle,
    theme,
    scheduledTime,
    slides,
    platforms: {
      linkedin: {
        enabled: true,
        caption: linkedinCaption,
        hashtags: parsedData.linkedinHashtags || ['#GarageDoorRepair', '#TradeContractors', '#FieldService'],
        format: 'portrait_4_5',
        status: 'draft',
        retryCount: 0,
      },
      instagram: {
        enabled: true,
        caption: instagramCaption,
        hashtags: parsedData.instagramHashtags || ['#garagedoorrepair', '#garagedoors', '#contractorlife'],
        format: 'portrait_4_5',
        status: 'draft',
        retryCount: 0,
      },
    },
    renderedAssets: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  db.saveCampaign(campaign);

  db.addLog({
    campaignId: campaign.id,
    campaignTitle: campaign.title,
    platform: 'linkedin',
    action: 'scheduled_trigger',
    status: 'success',
    message: `Generated 7-slide campaign [Motivation: ${buyingMotivation}, CTA: ${ctaType}] using ${MODEL_NAME}.`,
  });

  return campaign;
}

/**
 * Sanitizes fabricated claims or hype language into honest trade wording
 */
function sanitizeHypeClaims(text: string): string {
  if (!text) return '';
  return text
    .replace(/guaranteed\s+(10x|increase|revenue|bookings|savings)/gi, 'could help increase')
    .replace(/guaranteed/gi, 'potential')
    .replace(/100%\s+guarantee/gi, 'pilot-tested')
    .replace(/fire\s+your\s+staff/gi, 'support your team')
    .replace(/make\s+\$[0-9,]+\s+overnight/gi, 'protect revenue opportunities');
}

/**
 * Returns the daily schedule plan for 4 daily posts.
 * Rule: Exactly 3 posts directing to the BIO LINK (Calculator, Voice Agent, or Hub)
 *       + Exactly 1 post directing to DM "CALC" or "VOICE" for the direct link
 */
export function getDailyPlanForDay(dayOfWeek: number = new Date().getDay()): Array<{
  pillarId: ContentPillarId;
  buyingMotivation: BuyingMotivation;
  ctaType: CtaType;
  theme: SlideTheme;
  slot: string;
  hasJoke: boolean;
}> {
  // Rotate through 6 distinct color themes so no 2 posts in a day ever share a color
  const themeRoster: SlideTheme[] = [
    'garage-amber',
    'precision-blueprint',
    'midnight-crimson',
    'modern-navy',
    'emerald-minimal',
    'industrial-copper',
  ];

  // Rotate starting offset daily
  const offset = (dayOfWeek * 2) % themeRoster.length;
  const themeSlot1 = themeRoster[offset % themeRoster.length];
  const themeSlot2 = themeRoster[(offset + 1) % themeRoster.length];
  const themeSlot3 = themeRoster[(offset + 2) % themeRoster.length];
  const themeSlot4 = themeRoster[(offset + 3) % themeRoster.length];

  return [
    {
      pillarId: 'missed-calls',
      buyingMotivation: 'make_money',
      ctaType: 'bio_calculator', // Slot 1 (08:15): Bio Link (Calculator focus)
      theme: themeSlot1,
      slot: '08:15',
      hasJoke: true, // Relatable garage door humor
    },
    {
      pillarId: 'after-hours',
      buyingMotivation: 'reduce_pain',
      ctaType: 'bio_voice_agent', // Slot 2 (11:45): Bio Link (Voice Agent Demo focus)
      theme: themeSlot2,
      slot: '11:45',
      hasJoke: false,
    },
    {
      pillarId: 'lead-capture-booking',
      buyingMotivation: 'gain_time',
      ctaType: 'bio_hub', // Slot 3 (15:30): Bio Link (Full Hub: Calculator + Voice Demo)
      theme: themeSlot3,
      slot: '15:30',
      hasJoke: false,
    },
    {
      pillarId: 'ai-agent-demo',
      buyingMotivation: 'reduce_waste',
      ctaType: 'dm_calc_or_voice', // Slot 4 (18:45): DM "CALC" or "VOICE" for direct link
      theme: themeSlot4,
      slot: '18:45',
      hasJoke: true, // Relatable garage door humor
    },
  ];
}

/**
 * Programmatic Validation & Auto-Enforcement of the 4 Daily Posts:
 * 1. Exactly 3 posts directing users to the BIO LINK (Linktree / Bio hub)
 * 2. Exactly 1 post directing users to DM "CALC" or "VOICE"
 * 3. Slide 7 must contain the corresponding action button & metric
 * 4. Both LinkedIn and Instagram captions adapted properly
 */
export function validateAndEnforceDailyBatch(
  campaigns: Campaign[],
  dayOfWeek: number = new Date().getDay()
): { validation: CtaBatchValidation; campaigns: Campaign[] } {
  const issues: string[] = [];
  const strategy = db.getStrategy();

  if (campaigns.length !== 4) {
    issues.push(`Expected 4 campaigns for daily batch, found ${campaigns.length}.`);
  }

  const targetPlan = getDailyPlanForDay(dayOfWeek);

  // Enforce rule: Exactly 3 Bio Link posts (Slots 0, 1, 2) and exactly 1 DM post (Slot 3)
  const revisedCampaigns = campaigns.map((campaign, idx) => {
    const targetSlotPlan = targetPlan[idx % targetPlan.length];
    const desiredCta = targetSlotPlan.ctaType;
    const currentCta = normalizeCtaType(campaign.ctaType);

    let needsRevision = false;
    if (currentCta !== desiredCta) {
      needsRevision = true;
      issues.push(`Slot 0${idx + 1} (${campaign.scheduledTime}) revised to enforce CTA [${desiredCta}].`);
    }

    const ctaSpec = getCtaCopy(desiredCta, idx, strategy.demoPhoneNumber, strategy.websiteUrl);
    const liNeedsLink = desiredCta === 'bio_calculator' || desiredCta === 'dm_calc_or_voice'
      ? !campaign.platforms.linkedin.caption.includes(CALCULATOR_URL)
      : desiredCta === 'bio_voice_agent'
      ? !campaign.platforms.linkedin.caption.includes('stepstoneai.agency')
      : !campaign.platforms.linkedin.caption.includes(CALCULATOR_URL) || !campaign.platforms.linkedin.caption.includes('stepstoneai.agency');

    const liHasBioWord = /link in (our|my) bio/i.test(campaign.platforms.linkedin.caption);

    if (!needsRevision && !liNeedsLink && !liHasBioWord) {
      return campaign;
    }

    // Auto-revise the campaign
    const updatedSlides = campaign.slides.map((s, sIdx) => {
      if (sIdx === 6 || s.slideNumber === 7) {
        return {
          ...s,
          headline: ctaSpec.slideHeadline,
          bodyText: ctaSpec.slideBody,
          highlightMetric: ctaSpec.slideMetric,
          ctaUrl: desiredCta === 'bio_calculator' ? CALCULATOR_URL : undefined,
          icon: desiredCta === 'dm_calc_or_voice' ? 'message-square' : desiredCta === 'bio_voice_agent' ? 'phone-call' : 'dollar-sign',
        };
      }
      return s;
    });

    let updatedLiCaption = campaign.platforms.linkedin.caption;
    let updatedIgCaption = campaign.platforms.instagram.caption;

    // Strip old CTA links/texts
    updatedLiCaption = stripOldCtas(updatedLiCaption);
    updatedIgCaption = stripOldCtas(updatedIgCaption);

    // Append new platform-adapted CTA
    updatedLiCaption += ctaSpec.linkedinCta;
    updatedIgCaption += ctaSpec.instagramCta;

    const revised: Campaign = {
      ...campaign,
      ctaType: desiredCta,
      slides: updatedSlides,
      platforms: {
        ...campaign.platforms,
        linkedin: {
          ...campaign.platforms.linkedin,
          caption: sanitizeHypeClaims(updatedLiCaption),
        },
        instagram: {
          ...campaign.platforms.instagram,
          caption: sanitizeHypeClaims(updatedIgCaption),
        },
      },
      updatedAt: new Date().toISOString(),
    };

    db.saveCampaign(revised);
    return revised;
  });

  const bioLinkCount = revisedCampaigns.filter((c) =>
    ['bio_calculator', 'bio_voice_agent', 'bio_hub'].includes(normalizeCtaType(c.ctaType))
  ).length;

  const dmKeywordCount = revisedCampaigns.filter((c) =>
    normalizeCtaType(c.ctaType) === 'dm_calc_or_voice'
  ).length;

  const validation: CtaBatchValidation = {
    valid: bioLinkCount === 3 && dmKeywordCount === 1 && revisedCampaigns.length === 4,
    bioLinkCount,
    dmKeywordCount,
    calculatorCount: bioLinkCount,
    alternativeCount: dmKeywordCount,
    distinctAlternativesCount: 1,
    issues,
  };

  return { validation, campaigns: revisedCampaigns };
}

function stripOldCtas(caption: string): string {
  return caption
    .replace(/https:\/\/garage-door-lost-revenue-caculator\.vercel\.app\/?/gi, '')
    .replace(/https:\/\/stepstoneai\.agency\/?/gi, '')
    .replace(/\(Or dial our live 24\/7 contractor test line:.*?\)/gi, '')
    .replace(/DM me CALCULATOR and I’ll send you the free garage door revenue-loss calculator\./gi, '')
    .replace(/Want to hear how an AI voice agent handles garage door calls\? Go to the link in my bio and call the demo yourself\./gi, '')
    .replace(/Interested in handling more missed calls\? DM me and let’s talk\./gi, '')
    .replace(/(head over to|tap|check|go to) the link in (our|my) bio[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/link in (our|my) bio[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/Want the direct link[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/💬 Want the direct links[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/📊 Want to run your numbers[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/🎧 Curious how an AI voice agent[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/🛠️ Stop letting high-ticket jobs slip[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/How much revenue could missed calls be costing[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/Ready to stop evening phone tag[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/Want to hear how an AI voice agent answers and triages[\s\S]*?(?=\n\n|#|$)/gi, '')
    .replace(/\n\s*\n\s*$/g, '')
    .trim();
}

/**
 * Batch generation for 4 daily campaigns enforcing:
 * - Exactly 2 Calculator CTAs (Post 1 & Post 3)
 * - Exactly 2 Distinct Alternative CTAs (Post 2 & Post 4)
 * - Programmatic validation & auto-enforcement
 */
export async function generateDailyBatch(): Promise<Campaign[]> {
  const schedule = db.getSchedule();
  const dayOfWeek = new Date().getDay();
  const dailyPlans = getDailyPlanForDay(dayOfWeek);

  const rawCampaigns: Campaign[] = [];

  for (let i = 0; i < dailyPlans.length; i++) {
    const plan = dailyPlans[i];
    const targetSlot = schedule.dailySlots[i] || plan.slot;
    try {
      const camp = await generateSingleCampaign({
        pillarId: plan.pillarId,
        buyingMotivation: plan.buyingMotivation,
        ctaType: plan.ctaType,
        theme: plan.theme,
        targetSlot,
        hasJoke: plan.hasJoke,
      });
      rawCampaigns.push(camp);
    } catch (err) {
      console.warn(`[Batch Generation] Slot ${targetSlot} generation warning, using autonomous trade fallback:`, err);
      const camp = generateCampaignOfflineFallback({
        pillarId: plan.pillarId,
        buyingMotivation: plan.buyingMotivation,
        ctaType: plan.ctaType,
        theme: plan.theme,
        targetSlot,
        hasJoke: plan.hasJoke,
      });
      rawCampaigns.push(camp);
    }
  }

  // PROGRAMMATIC GUARANTEE: Validate and enforce all 4 rules
  const { validation, campaigns } = validateAndEnforceDailyBatch(rawCampaigns, dayOfWeek);

  console.log(
    `[Batch Generation] Validation: ${validation.valid ? 'PASSED' : 'ADJUSTED'}. Calculator CTAs: ${validation.calculatorCount}/2, Distinct Alternative CTAs: ${validation.distinctAlternativesCount}/2.`
  );

  return campaigns;
}
