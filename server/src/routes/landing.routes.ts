import { Router } from "express";

import { getLandingPage, getLandingSeoHead, getRobotsTxt, getSitemap, getSitemapIndex } from "../controllers/landing.controller";

const router = Router();

router.get("/", getLandingPage);
router.get("/seo-head", getLandingSeoHead);
// Served at /robots.txt, /sitemap.xml and /sitemap_index.xml by the client's web server (nginx, Vercel, Vite).
router.get("/robots.txt", getRobotsTxt);
router.get("/sitemap.xml", getSitemap);
router.get("/sitemap_index.xml", getSitemapIndex);

export default router;
