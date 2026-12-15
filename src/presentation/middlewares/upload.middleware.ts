import multer from "multer";
import type { StorageEngine } from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import { v2 as cloudinary } from "cloudinary";
import type { Request } from "express";
import type { FileFilterCallback } from "multer";
import { MAX_FILE_SIZE } from "../../shared/constants/index";

const cloudinaryUrl = process.env.CLOUDINARY_URL;

if (!cloudinaryUrl) {
  throw new Error("CLOUDINARY_URL is not configured");
}

cloudinary.config({
  url: cloudinaryUrl,
});

const getFolder = (fieldname: string): string => {
  if (fieldname === "profileImage") return "renove/profiles";
  if (fieldname === "attachments") return "renove/attachments";
  return "renove/certifications";
};

const storage = new CloudinaryStorage({
  cloudinary,
  params: async (_req: Request, file: Express.Multer.File) => ({
    folder: getFolder(file.fieldname),
    resource_type: file.mimetype === "application/pdf" ? "raw" : "image",
    public_id: `${Date.now()}-${file.originalname
      .split(".")[0]
      .replace(/[^a-z0-9]/gi, "_")}`,
  }),
});

const cloudinaryStorage: StorageEngine = {
  _handleFile(req, file, callback) {
    storage._handleFile(req, file, (error, info) => {
      if (error) {
        console.error("[Cloudinary Upload Error]:", error);
        return callback(error);
      }

      if (!info) {
        return callback(new Error("Cloudinary returned no upload information"));
      }

      const uploadedFile = info as Express.Multer.File & {
        path?: string;
        location?: string;
      };

      uploadedFile.location = uploadedFile.path ?? "";

      callback(null, uploadedFile);
    });
  },

  _removeFile(req, file, callback) {
    storage._removeFile(req, file, callback);
  },
};

const fileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: FileFilterCallback
) => {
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
  storage: cloudinaryStorage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
});
