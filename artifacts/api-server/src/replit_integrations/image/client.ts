import fs from "node:fs";
import OpenAI, { toFile } from "openai";
import { Buffer } from "node:buffer";
import { getImageModelConfig } from "../../config/models";

export const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
});

/**
 * Generate an image and return as Buffer.
 * Uses the configured OpenAI image model (default: gpt-image-2).
 */
export async function generateImageBuffer(
  prompt: string,
  size: "1024x1024" | "512x512" | "256x256" = "1024x1024"
): Promise<Buffer> {
  const response = await openai.images.generate({
    model: getImageModelConfig().openaiFallback,
    prompt,
    size,
  });
  const base64 = response.data?.[0]?.b64_json;
  if (!base64) throw new Error("Image provider returned no image data.");
  return Buffer.from(base64, "base64");
}

/**
 * Edit/combine multiple images into a composite.
 * Uses the configured OpenAI image model (default: gpt-image-2).
 */
export async function editImages(
  imageFiles: string[],
  prompt: string,
  outputPath?: string
): Promise<Buffer> {
  const images = await Promise.all(
    imageFiles.map((file) =>
      toFile(fs.createReadStream(file), file, {
        type: "image/png",
      })
    )
  );

  const response = await openai.images.edit({
    model: getImageModelConfig().openaiFallback,
    image: images,
    prompt,
  });

  const imageBase64 = response.data?.[0]?.b64_json;
  if (!imageBase64) throw new Error("Image provider returned no edited image data.");
  const imageBytes = Buffer.from(imageBase64, "base64");

  if (outputPath) {
    fs.writeFileSync(outputPath, imageBytes);
  }

  return imageBytes;
}

