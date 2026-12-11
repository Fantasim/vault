// "Leave site?" is asked while files are being added. Starting a download navigates to the file's address (the service
// worker answers with an attachment, so the page stays), and that must not ask. The download holds the question off for a
// moment around the navigation.
let until = 0

export function holdLeavePrompt(ms = 4000): void {
  until = Date.now() + ms
}

export function leavePromptHeld(): boolean {
  return Date.now() < until
}
