// The same rule as parseRepoUrl in the backend. This check only gives a quick answer:
// the backend checks again, because anyone can call it without this website.
const REPO_URL_PATTERN = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/;

// Returns what is wrong with the link, or null if it looks fine.
export function checkRepoUrl(input: string): string | null {
  const url = input.trim();
  if (url === "") return "Paste the link of a GitHub repo first.";
  if (!REPO_URL_PATTERN.test(url)) {
    return "That is not a repo link we can read. It should look like https://github.com/owner/repo";
  }
  return null;
}
