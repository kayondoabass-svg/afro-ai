import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { GithubProjectDialog, githubRepositoryUrl } from "./github-project-dialog";

const reply = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
const props = { open: true, conversationId: 12, onClose: vi.fn(), onImported: vi.fn(), prepareExport: vi.fn(async () => {}) };

describe("GitHub project workflow", () => {
  it("recognizes repository links, not lookalike hosts or raw files", () => {
    expect(githubRepositoryUrl("Help me import https://github.com/team/app")).toBe("https://github.com/team/app");
    expect(githubRepositoryUrl("https://github.com/team/app.git")).toBe("https://github.com/team/app.git");
    expect(githubRepositoryUrl("https://github.com/team/app/tree/main")).toBeNull();
    expect(githubRepositoryUrl("https://github.com/team/app/blob/main/file.ts")).toBeNull();
    expect(githubRepositoryUrl("https://github.com/team/app?tab=readme")).toBeNull();
    expect(githubRepositoryUrl("https://github.com.evil.example/team/app")).toBeNull();
    expect(githubRepositoryUrl("https://raw.githubusercontent.com/team/app/main/index.html")).toBeNull();
  });

  it("normalizes /tree/branch/subfolder links and still blocks /blob links", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => String(url).endsWith("/repos")
      ? reply({ repos: [] })
      : reply({ connected: true }));
    render(<GithubProjectDialog {...props} mode="import" url="https://github.com/team/app/blob/main/index.ts" />);
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    expect(screen.getByRole("button", { name: "Import project files" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/GitHub repository URL/), { target: { value: "https://github.com/team/app/tree/dev/apps/web" } });
    expect(screen.getByText(/Normalized link: team\/app · branch dev · folder apps\/web/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import project files" })).toBeEnabled();
  });

  it("imports server-scanned files only after confirmation and displays exclusions", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (String(url).endsWith("/status")) return reply({ connected: true });
      if (String(url).endsWith("/repos")) return reply({ repos: [] });
      return reply({ files: [{ path: "src/app.ts" }], repo: { owner: "team", name: "app", branch: "dev" }, excluded: [{ path: "logo.png", reason: "Binary unsupported" }] });
    });
    render(<GithubProjectDialog {...props} mode="import" url="https://github.com/team/app" />);
    const button = screen.getByRole("button", { name: "Import project files" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Branch/), { target: { value: "dev" } });
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    fireEvent.click(button);
    await screen.findByText("logo.png: Binary unsupported");
    expect(fetchMock).toHaveBeenCalledWith("/api/github/import", expect.objectContaining({ body: JSON.stringify({ conversationId: 12, url: "https://github.com/team/app", branch: "dev", mode: "merge" }) }));
    expect(props.onImported).toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("labels safe binary assets separately and explains transfer limits and LFS exclusion", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (String(url).endsWith("/status")) return reply({ connected: true });
      if (String(url).endsWith("/repos")) return reply({ repos: [] });
      return reply({ files: [{ path: "assets/logo.png", language: "binary", encoding: "base64", content: "AP8B" }, { path: "index.html", language: "html", content: "hi" }], repo: { owner: "team", name: "app", branch: "main" }, excluded: [{ path: "large.psd", reason: "Unsupported binary file" }] });
    });
    render(<GithubProjectDialog {...props} mode="import" url="https://github.com/team/app" />);
    expect(screen.getByText(/2 MB per file, 15 MB per project, and 500 files/)).toHaveTextContent("Git LFS objects are not imported or exported");
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    fireEvent.click(screen.getByRole("button", { name: "Import project files" }));
    expect(await screen.findByText(/assets\/logo.png/)).toHaveTextContent("binary asset");
    expect(screen.getByText(/index.html/)).toHaveTextContent("(text)");
    expect(screen.getByText(/large.psd/)).toHaveTextContent("Unsupported binary file");
  });

  it("lets connected users pick a repo and branch and offers guided recovery on size errors", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      const u = String(url);
      if (u.endsWith("/status")) return reply({ connected: true });
      if (u.endsWith("/repos")) return reply({ repos: [{ fullName: "acme/web-app", owner: "acme", name: "web-app", url: "https://github.com/acme/web-app", defaultBranch: "main", private: true, description: "Client site" }] });
      if (u.endsWith("/branches")) return reply({ branches: [{ name: "main" }, { name: "staging" }] });
      return reply({ error: "Repository exceeds the 15 MB transfer limit" }, 413);
    });
    render(<GithubProjectDialog {...props} mode="import" />);
    const repoBtn = await screen.findByText("acme/web-app");
    fireEvent.click(repoBtn);
    await screen.findByRole("option", { name: "staging" });
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    fireEvent.click(screen.getByRole("button", { name: "Import project files" }));
    expect(await screen.findByText("Quick ways to import this repository:")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Switch to Source code only" }));
    expect(screen.getByLabelText(/Source code only/)).toBeChecked();
  });

  it("restores branch, subfolder, and sourceCodeOnly across OAuth return and passes summary to onImported", async () => {
    const onImported = vi.fn();
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (String(url).endsWith("/status")) return reply({ connected: true });
      if (String(url).endsWith("/repos")) return reply({ repos: [] });
      return reply({
        files: [{ path: "src/app.ts" }],
        repo: { owner: "team", name: "app", branch: "staging", subpath: "apps/web" },
        summary: { importedCount: 1, excludedCount: 2, projectKindLabel: "React / Vite App" },
        excluded: [],
      });
    });
    render(
      <GithubProjectDialog
        {...props}
        onImported={onImported}
        mode="import"
        url="https://github.com/team/app"
        initialBranch="staging"
        initialSubpath="apps/web"
        initialSourceCodeOnly={true}
      />,
    );
    expect(screen.getByLabelText(/Branch/)).toHaveValue("staging");
    expect(screen.getByLabelText(/Subfolder/)).toHaveValue("apps/web");
    expect(screen.getByLabelText(/Source code only/)).toBeChecked();
    const checkboxes = screen.getAllByRole("checkbox");
    fireEvent.click(checkboxes[checkboxes.length - 1]);
    fireEvent.click(screen.getByRole("button", { name: "Import project files" }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith(expect.objectContaining({
      summary: expect.objectContaining({ importedCount: 1, projectKindLabel: "React / Vite App" }),
    })));
  });

  it("defaults to private, reviews only changed paths, and binds push to reviewed SHA", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (String(url).endsWith("/status")) return reply({ connected: true });
      if (String(url).endsWith("/preview")) return reply({ owner: "team", repoName: "app", branch: "main", baseSha: "abc", files: [{ path: "src/app.ts", change: "update" }, { path: "README.md", change: "unchanged" }] });
      return reply({ repoUrl: "https://github.com/team/app" });
    });
    render(<GithubProjectDialog {...props} mode="export" />);
    expect(screen.getByLabelText("Visibility for new repository")).toHaveValue("private");
    fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "app" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Review changed files" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Review changed files" }));
    await screen.findByText("update src/app.ts");
    expect(screen.queryByText(/README.md/)).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm and push commit" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and push commit" }));
    await screen.findByText("View repository");
    expect(fetchMock).toHaveBeenCalledWith("/api/github/export", expect.objectContaining({ body: JSON.stringify({ conversationId: 12, repoName: "app", branch: "main", visibility: "private", message: "Update project from Afro AI", expectedSha: "abc" }) }));
  });

  it("requires another review after remote conflict", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (String(url).endsWith("/status")) return reply({ connected: true });
      if (String(url).endsWith("/preview")) return reply({ owner: "team", repoName: "app", branch: "main", baseSha: "abc", files: [{ path: "index.html", change: "add" }] });
      return reply({ error: "Conflict" }, 409);
    });
    render(<GithubProjectDialog {...props} mode="export" />);
    fireEvent.change(screen.getByLabelText("Repository name"), { target: { value: "app" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Review changed files" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Review changed files" }));
    await screen.findByText("add index.html");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and push commit" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).toHaveTextContent("remote branch or project changed");
    expect(screen.queryByRole("button", { name: "Confirm and push commit" })).toBeNull();
  });
});