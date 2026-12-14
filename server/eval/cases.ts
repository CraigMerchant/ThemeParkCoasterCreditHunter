// Trip requests for `npm run eval`. Each runs through the real guard and
// planner, and the resulting itinerary is checked in code (see graders.js).
//
//   maxDays         the plan may not have more days than this
//   month           1-12: every dated day must fall in that month's next occurrence
//   excludeKiddie   no kiddie/junior or VeryLow/Low thrill coasters
//   excludeFamily   no family coasters either
//   minThrillLevel  every coaster at least this ThrillLevel
//   maxLegMinutes   longest drive allowed between two parks on the same day
//   maxMoveMinutes  longest drive allowed from one day's last park to the next day's first
export interface EvalCase {
  id: string;
  query?: string;
  maxDays?: number;
  month?: number;
  excludeKiddie?: boolean;
  excludeFamily?: boolean;
  minThrillLevel?: "VeryLow" | "Low" | "Medium" | "High" | "VeryHigh";
  maxLegMinutes?: number;
  maxMoveMinutes?: number;
}

export const CASES: (EvalCase & { query: string })[] = [
  {
    id: "amsterdam-may",
    query:
      "I've got 4 days in May, flying into Amsterdam. Get me as many new credits as possible, and I'd rather skip kiddie coasters.",
    maxDays: 4,
    month: 5,
    excludeKiddie: true,
  },
  {
    id: "orlando-thrills",
    query:
      "A long weekend in Orlando in March. Big thrill coasters only, I don't care about the rest.",
    maxDays: 4,
    month: 3,
    minThrillLevel: "High",
  },
  {
    id: "london-day-trip",
    query:
      "One day trip from London in July. No family coasters please, I want proper thrills.",
    maxDays: 1,
    month: 7,
    excludeFamily: true,
  },
  {
    id: "paris-3-days",
    query:
      "Three days near Paris in June to rack up as many new coasters as I can.",
    maxDays: 3,
    month: 6,
  },
  {
    id: "tokyo-2-days",
    query:
      "Two days in Tokyo in April. Which parks give me the most new credits?",
    maxDays: 2,
    month: 4,
  },
  {
    id: "ohio-week",
    query:
      "A week around Ohio in August, starting from Cleveland. Skip the kiddie rides.",
    maxDays: 7,
    month: 8,
    excludeKiddie: true,
    // Ohio's two big parks are about 4.3 hours apart, so one longer move is unavoidable.
    maxMoveMinutes: 300,
  },
  {
    id: "copenhagen-weekend",
    query: "A weekend in Copenhagen in September, coasters only.",
    maxDays: 2,
    month: 9,
  },
  {
    id: "socal-october",
    query:
      "3 days in Los Angeles in October, as many new coasters as possible but no kiddie coasters.",
    maxDays: 3,
    month: 10,
    excludeKiddie: true,
  },
];

export const DEFAULT_LIMITS = { maxLegMinutes: 120, maxMoveMinutes: 240 };
