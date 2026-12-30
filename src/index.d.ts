/** One app, as `/get` sees it. */
export interface App {
  /** The app's App Store page, when it is known. Apple is then never asked, and `bundleId` and `testflight` aren't needed. */
  store?: string;
  /** The app's bundle ID in the App Store, such as "com.example.app". Asked of Apple while `store` isn't set. */
  bundleId?: string;
  /** Where iPhones go while the App Store doesn't have the app, or has never answered: a TestFlight link. */
  testflight?: string;
  /** The Google Play package, once it has a listing. Empty or missing sends Android to `waitlist`. */
  play?: string;
  /** True when the App Store app also runs on a Mac, so a Mac goes to the store. */
  mac?: boolean;
  /** Where a computer goes, such as "/#get". */
  home: string;
  /** The "no Android app yet" page, such as "/android". */
  waitlist: string;
  /** What an invite code is added to, such as "/p/". */
  invite: string;
}

export type Platform = "android" | "ios" | "mac" | "other";

export function appStorePage(app: { bundleId: string }): Promise<{ id: number; url: string } | null>;
export function appStoreVersion(app: { bundleId: string }): Promise<string | false | null>;
export function platform(request: { headers: Headers }): Platform;
export function playPage(app: Pick<App, "play">, invite?: string | null): string;
export function handleGet(request: Request, app: App): Promise<Response>;

/** The part of a D1 database the list uses. */
export interface ListDatabase {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<{ meta: { changes?: number } }>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
}

export function validEmail(email: unknown): boolean;
export function readContact(input: unknown, country?: string | null): string | null;
export function join(db: ListDatabase, contact: string, invite?: string | null): Promise<unknown>;
export function listed(db: ListDatabase, contact: string): Promise<boolean>;
export class Unreachable extends Error {}

export type Sender = (contact: string, inviteCode: string | null) => Promise<unknown>;
export function tellEveryone(db: ListDatabase, send: { email?: Sender; text?: Sender }): Promise<void>;

export interface LaunchEmail {
  from: string | { email: string; name: string };
  subject: string;
  text: string;
  html?: string;
}
export function cloudflareEmail(
  binding: { send(message: LaunchEmail & { to: string }): Promise<unknown> },
  message: (inviteCode: string | null) => LaunchEmail | Promise<LaunchEmail>,
): Sender;

export interface TwilioAccount {
  /** The account's SID, "AC…". */
  account: string;
  /** An API key's SID, "SK…". */
  key: string;
  secret: string;
  /** The number that sends, "+1…", or a messaging service, "MG…". */
  from: string;
}
export function twilioText(twilio: TwilioAccount, message: (inviteCode: string | null) => string | Promise<string>): Sender;

export function contactFragment(contact: string): string;
export function takeContact(
  location?: { hash: string; pathname: string; search: string },
  history?: { replaceState(data: unknown, unused: string, url: string): void },
): string | null;
export const contactScript: string;
export function handleContactScript(): Response;
