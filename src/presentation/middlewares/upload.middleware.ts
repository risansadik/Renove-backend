import multer from "multer";
import { S3Client } from "@aws-sdk/client-s3";
import multerS3 from "multer-s3";
import dotenv from "dotenv";
import type { Request } from "express";
import type { FileFilterCallback } from "multer";
import fs from "fs";
import path from "path";
import { MAX_FILE_SIZE, S3_CONFIG } from "../../shared/constants/index";

dotenv.config();

const useS3 = process.env.USE_S3 === "true";

// Helper to determine destination subfolder
const getFolder = (fieldname: string): string => {
  if (fieldname === "profileImage") return "profiles";
  if (fieldname === "attachments") return "attachments";
  return "certifications";
};

// Disk Storage Implementation (safe, reliable fallback or default)
const diskStorage = multer.diskStorage({
  destination: (_req: Request, file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) => {
    const folder = getFolder(file.fieldname);
    const uploadPath = path.join(process.cwd(), "uploads", folder);
    fs.mkdirSync(uploadPath, { recursive: true });
    cb(null, uploadPath);
  },
  filename: (_req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) => {
    const timestamp = Date.now();
    const sanitizedName = file.originalname.split(".")[0].replace(/[^a-z0-9]/gi, "_");
    const extension = file.originalname.split(".").pop();
    const filename = `${timestamp}-${sanitizedName}.${extension}`;

    // Populate file.location so all downstream controllers continue to work
    const folder = getFolder(file.fieldname);
    const appUrl = process.env.APP_URL || "http://localhost:5000";
    (file as Express.Multer.File & { location: string }).location = `${appUrl}/uploads/${folder}/${filename}`;

    cb(null, filename);
  },
});

let storage: multer.StorageEngine = diskStorage;

if (useS3 && S3_CONFIG.ACCESS_KEY && S3_CONFIG.SECRET_KEY) {
  try {
    const s3 = new S3Client({
      region: S3_CONFIG.REGION,
      credentials: {
        accessKeyId: S3_CONFIG.ACCESS_KEY,
        secretAccessKey: S3_CONFIG.SECRET_KEY,
      },
    });

    storage = multerS3({
      s3,
      bucket: S3_CONFIG.BUCKET_NAME,
      contentType: multerS3.AUTO_CONTENT_TYPE,
      metadata: (
        _req: Request,
        file: Express.Multer.File,
        cb: (error: Error | null, metadata?: Record<string, string>) => void
      ) => {
        cb(null, { fieldName: file.fieldname });
      },
      key: (
        _req: Request,
        file: Express.Multer.File,
        cb: (error: Error | null, key?: string) => void
      ) => {
        const folder = getFolder(file.fieldname);
        const timestamp = Date.now();
        const sanitizedName = file.originalname.split(".")[0].replace(/[^a-z0-9]/gi, "_");
        const extension = file.originalname.split(".").pop();
        cb(null, `renove/${folder}/${timestamp}-${sanitizedName}.${extension}`);
      },
    });
  } catch (err) {
    console.warn("[Upload] Could not initialize S3 storage, using local disk storage:", err);
    storage = diskStorage;
  }
}

const fileFilter = (_req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
  const allowedTypes = [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
  ];

  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Invalid file type. Only PDF and images are allowed."));
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
});
