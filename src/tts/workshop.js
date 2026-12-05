// @ts-check
/**
 * Steam Workshop integration for loading Tabletop Simulator mods.
 *
 * Fetches mod data from the Steam Web API and downloads the save file JSON.
 * TTS Workshop mods are plain JSON save files uploaded to Steam Cloud.
 *
 * Workshop URL format: https://steamcommunity.com/sharedfiles/filedetails/?id=XXXXXXXXXX
 * Steam API: POST https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/
 */

import { isDotNetBinary, deserializeDotNet, convertToTTSSave } from "./dotnet-deserializer.js";
import { isBSON, decodeBSON } from "./bson-decode.js";

const TTS_APP_ID = 286160;

/**
 * Extract a Workshop item ID from various URL/ID formats.
 * @param {string} input - Workshop URL, ID string, or numeric ID
 * @returns {string|null} The numeric Workshop ID, or null if invalid
 */
export function parseWorkshopId(input) {
  if (!input) return null;
  input = input.trim();

  // Direct numeric ID
  if (/^\d+$/.test(input)) return input;

  // Full Steam Workshop URL
  const urlMatch = input.match(/(?:steamcommunity\.com\/sharedfiles\/filedetails\/?\?id=)(\d+)/);
  if (urlMatch) return urlMatch[1];

  // Short format: steam://url/CommunityFilePage/XXXXX
  const steamMatch = input.match(/steam:\/\/.*?\/(\d+)/);
  if (steamMatch) return steamMatch[1];

  return null;
}

/**
 * Fetch Workshop item metadata from the Steam Web API.
 * Uses GetPublishedFileDetails which doesn't require an API key for public items.
 *
 * @param {string} workshopId - The numeric Workshop item ID
 * @returns {Promise<WorkshopItemDetails|null>}
 */
export async function getWorkshopDetails(workshopId) {
  const url = "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/";

  const body = new URLSearchParams();
  body.set("itemcount", "1");
  body.set("publishedfileids[0]", workshopId);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!response.ok) {
      console.error(`[Workshop] API request failed: ${response.status}`);
      return null;
    }

    const data = await response.json();
    const item = data?.response?.publishedfiledetails?.[0];

    if (!item || item.result !== 1) {
      console.error(`[Workshop] Item not found or not public: ${workshopId}`);
      return null;
    }

    return {
      id: item.publishedfileid,
      title: item.title || "Untitled",
      description: item.description || "",
      fileUrl: item.file_url || null,
      fileSize: item.file_size || 0,
      previewUrl: item.preview_url || null,
      creator: item.creator || "",
      tags: (item.tags || []).map((/** @type {any} */ t) => t.tag),
      timeCreated: item.time_created || 0,
      timeUpdated: item.time_updated || 0,
      hcontentFile: item.hcontent_file || null,
    };
  } catch (e) {
    console.error("[Workshop] Failed to fetch details:", e);
    return null;
  }
}

/**
 * Download the Workshop mod's save file JSON.
 *
 * @param {WorkshopItemDetails} details - Workshop item details
 * @returns {Promise<object|null>} Parsed TTS save JSON, or null on failure
 */
export async function downloadWorkshopMod(details) {
  if (!details.fileUrl) {
    console.error("[Workshop] No file_url available for this mod.");
    console.error("[Workshop] This may require a Steam Web API key to resolve via GetUGCFileDetails.");
    return null;
  }

  try {
    console.log(`[Workshop] Downloading: ${details.title} (${formatBytes(details.fileSize)})`);
    const response = await fetch(details.fileUrl);

    if (!response.ok) {
      console.error(`[Workshop] Download failed: ${response.status}`);
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();

    // Check if it's BSON (modern TTS Workshop format, ~2020+)
    if (isBSON(arrayBuffer)) {
      console.log("[Workshop] Detected BSON format, decoding...");
      const saveData = decodeBSON(arrayBuffer);
      console.log(`[Workshop] Decoded BSON: ${saveData.SaveName || details.title} with ${saveData.ObjectStates?.length || 0} objects`);
      return saveData;
    }

    // Check if it's .NET BinaryFormatter (older TTS mods, ~2014-2016)
    if (isDotNetBinary(arrayBuffer)) {
      console.log("[Workshop] Detected .NET BinaryFormatter format, deserializing...");
      const dotNetObj = deserializeDotNet(arrayBuffer);
      const saveData = convertToTTSSave(dotNetObj);
      console.log(`[Workshop] Converted: ${saveData.ObjectStates?.length || 0} objects`);
      return saveData;
    }

    // Otherwise try JSON (plain text TTS saves)
    const text = new TextDecoder().decode(arrayBuffer);
    const saveData = JSON.parse(text);
    console.log(`[Workshop] Loaded JSON: ${saveData.SaveName || details.title}`);
    return saveData;
  } catch (e) {
    console.error("[Workshop] Failed to download/parse mod:", e);
    return null;
  }
}

/**
 * Full pipeline: resolve Workshop ID -> fetch details -> download mod.
 *
 * @param {string} input - Workshop URL or ID
 * @returns {Promise<{saveData: object, details: WorkshopItemDetails}|null>}
 */
export async function loadWorkshopMod(input) {
  const workshopId = parseWorkshopId(input);
  if (!workshopId) {
    console.error("[Workshop] Invalid Workshop ID or URL:", input);
    return null;
  }

  console.log(`[Workshop] Fetching details for item ${workshopId}...`);
  const details = await getWorkshopDetails(workshopId);
  if (!details) return null;

  console.log(`[Workshop] Found: "${details.title}" by ${details.creator}`);
  if (details.tags.length > 0) {
    console.log(`[Workshop] Tags: ${details.tags.join(", ")}`);
  }

  const saveData = await downloadWorkshopMod(details);
  if (!saveData) return null;

  return { saveData, details };
}

/**
 * Extract all external asset URLs from a TTS save file.
 * Useful for pre-fetching or caching assets.
 *
 * @param {object} saveData - Parsed TTS save JSON
 * @returns {AssetManifest}
 */
export function extractAssetUrls(saveData) {
  /** @type {Set<string>} */
  const imageUrls = new Set();
  /** @type {Set<string>} */
  const meshUrls = new Set();
  /** @type {Set<string>} */
  const assetBundleUrls = new Set();
  /** @type {Set<string>} */
  const otherUrls = new Set();

  function processUrl(url, set) {
    if (url && typeof url === "string" && url.startsWith("http")) {
      set.add(url);
    }
  }

  function walkObjects(objects) {
    if (!Array.isArray(objects)) return;

    for (const obj of objects) {
      // CustomDeck (card sheets)
      if (obj.CustomDeck) {
        for (const deck of Object.values(obj.CustomDeck)) {
          const d = /** @type {any} */ (deck);
          processUrl(d.FaceURL, imageUrls);
          processUrl(d.BackURL, imageUrls);
        }
      }

      // CustomImage (tokens, tiles)
      if (obj.CustomImage) {
        processUrl(obj.CustomImage.ImageURL, imageUrls);
        processUrl(obj.CustomImage.ImageSecondaryURL, imageUrls);
      }

      // CustomMesh (3D models)
      if (obj.CustomMesh) {
        processUrl(obj.CustomMesh.MeshURL, meshUrls);
        processUrl(obj.CustomMesh.DiffuseURL, imageUrls);
        processUrl(obj.CustomMesh.NormalURL, imageUrls);
        processUrl(obj.CustomMesh.ColliderURL, meshUrls);
      }

      // CustomAssetbundle
      if (obj.CustomAssetbundle) {
        processUrl(obj.CustomAssetbundle.AssetbundleURL, assetBundleUrls);
        processUrl(obj.CustomAssetbundle.AssetbundleSecondaryURL, assetBundleUrls);
      }

      // Custom_Board
      if (obj.CustomBoard) {
        processUrl(obj.CustomBoard.Image, imageUrls);
      }

      // Custom PDF
      if (obj.CustomPDF) {
        processUrl(obj.CustomPDF.PDFUrl, otherUrls);
      }

      // Contained objects (recursive)
      if (obj.ContainedObjects) {
        walkObjects(obj.ContainedObjects);
      }

      // States
      if (obj.States) {
        for (const state of Object.values(obj.States)) {
          walkObjects([state]);
        }
      }
    }
  }

  if (saveData.ObjectStates) {
    walkObjects(saveData.ObjectStates);
  }

  return {
    images: [...imageUrls],
    meshes: [...meshUrls],
    assetBundles: [...assetBundleUrls],
    other: [...otherUrls],
    total: imageUrls.size + meshUrls.size + assetBundleUrls.size + otherUrls.size,
  };
}

/**
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

/**
 * @typedef {Object} WorkshopItemDetails
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string|null} fileUrl
 * @property {number} fileSize
 * @property {string|null} previewUrl
 * @property {string} creator
 * @property {string[]} tags
 * @property {number} timeCreated
 * @property {number} timeUpdated
 * @property {string|null} hcontentFile
 */

/**
 * @typedef {Object} AssetManifest
 * @property {string[]} images
 * @property {string[]} meshes
 * @property {string[]} assetBundles
 * @property {string[]} other
 * @property {number} total
 */
