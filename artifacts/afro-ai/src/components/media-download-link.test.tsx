import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaDownloadLink } from "./media-download-link";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const link = () => render(
  <MediaDownloadLink href="/asset?download=1" previewUrl="/asset" fetchUrl="/asset?download=1" filename="a.png" aria-label="Download image">
    Download
  </MediaDownloadLink>,
);

describe("MediaDownloadLink", () => {
  it("keeps iPhone users in the app, with Save and Back to chat", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5, share });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("png", { headers: { "content-type": "image/png" } })));
    link();

    // fireEvent returns false when the browser's default navigation was cancelled.
    expect(fireEvent.click(screen.getByLabelText("Download image"))).toBe(false);
    await waitFor(() => expect(screen.getByTestId("button-media-save")).toBeEnabled());
    fireEvent.click(screen.getByTestId("button-media-save"));
    expect(share).toHaveBeenCalledWith({ files: [expect.objectContaining({ name: "a.png" })] });

    fireEvent.click(screen.getByTestId("button-media-back"));
    expect(screen.queryByTestId("button-media-save")).not.toBeInTheDocument();
  });

  it("offers a retry when the file cannot be read", async () => {
    vi.stubGlobal("navigator", { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    link();
    fireEvent.click(screen.getByLabelText("Download image"));
    expect(await screen.findByText("Try again")).toBeInTheDocument();
    expect(screen.getByTestId("button-media-back")).toBeInTheDocument();
  });

  it("leaves the normal download on other devices", () => {
    link();
    const anchor = screen.getByLabelText("Download image");
    expect(anchor).toHaveAttribute("download", "a.png");
    fireEvent.click(anchor);
    expect(screen.queryByTestId("button-media-back")).not.toBeInTheDocument();
  });
});
