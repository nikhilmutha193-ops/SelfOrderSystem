import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import {
  connectToken,
  disconnectToken,
  fetchNow,
  getInstagram,
  saveSerpApiKey,
  setReelHidden,
  updateFeed,
} from "./instagram.controller";

const instagramRoutes = Router();

// The landing page's own switch (Admin → Landing page → Reels) decides who may change this.
instagramRoutes.use(requireAuth("admin"), requireModule("landing"));
instagramRoutes.get("/", getInstagram);
instagramRoutes.put("/", updateFeed);
instagramRoutes.post("/fetch", fetchNow);
instagramRoutes.put("/token", connectToken);
instagramRoutes.delete("/token", disconnectToken);
instagramRoutes.put("/serpapi-key", saveSerpApiKey);
instagramRoutes.put("/reels/:id", setReelHidden);

export default instagramRoutes;
