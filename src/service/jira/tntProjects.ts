// TNT projects shown on the Sprint Review "Realizowane projekty w sprincie" slide.
// label = exact text on that slide; short = used in titles combining several projects (e.g. "CV / CEDC / CS");
// keys = matched as whole words (case-insensitive) in issue summary, components and labels. Order = priority.

export interface TntProject {
  label: string;
  short: string;
  keys: string[];
}

export const TNT_PROJECTS: TntProject[] = [
  { label: "Company Verifications", short: "CV", keys: ["[CV]", "company-verifications", "Company Verifications"] },
  { label: "Company Statuses", short: "CS", keys: ["[CS]", "company-statuses", "Company Statuses"] },
  { label: "Payments Module (Front)", short: "PM", keys: ["[PM]", "payments-module", "Payments Module"] },
  {
    label: "Register Form",
    short: "RF",
    keys: ["[RF]", "[FE]", "register-form", "Register Form", "Formularz Rejestracji", "formularz-rejestracji", "Registration"],
  },
  {
    label: "Customer Extended Data Center",
    short: "CEDC",
    keys: ["[CEDC]", "customer-extended-data-center", "Customer Extended Data Center"],
  },
  { label: "CRM Transbrokers", short: "CRM", keys: ["[CRM]", "crm-transbrokers", "CRM Transbrokers"] },
  { label: "OCPD-Tariff-Service", short: "OCPD-TS", keys: ["[OCPD-TS]", "ocpd-tariff-service", "OCPD-Tariff-Service"] },
  { label: "Direct OCPD", short: "DOCPD", keys: ["[DOCPD]", "direct-ocpd", "Direct OCPD"] },
  { label: "CBL, GFFP, FREDDIE", short: "GFFP", keys: ["[CBL]", "[GFFP]", "[FREDDIE]", "cbl", "gffp", "freddie"] },
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// a key must not be glued to letters, digits, "_" or "-" ("cbl" matches "[cbl]" and "cbl fix", not "cblx")
const WORD_CHAR = "[\\p{L}\\p{N}_-]";

const MATCHERS = TNT_PROJECTS.map((project) => ({
  project,
  pattern: new RegExp(
    `(?<!${WORD_CHAR})(?:${project.keys.map(escapeRegExp).join("|")})(?!${WORD_CHAR})`,
    "iu",
  ),
}));

export const detectTntProject = (issue: {
  summary?: string | null;
  components?: string[];
  labels?: string[];
}): TntProject | null => {
  const text = [issue.summary ?? "", ...(issue.components ?? []), ...(issue.labels ?? [])].join(" | ");
  return MATCHERS.find((m) => m.pattern.test(text))?.project ?? null;
};
