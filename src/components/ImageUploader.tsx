import { useState, useEffect } from "react";
import { Upload, Trash2, Star, ImageIcon } from "lucide-react";
import {
  saveImage,
  getEntityImages,
  deleteImage,
  setImagePrimary,
  getImageSrc,
  type ImageRecord,
} from "../lib/images";
import { useConfirm } from "./ConfirmDialog";

interface ImageUploaderProps {
  entityType: "design" | "sew_out";
  entityId: number;
  onUpload?: () => void;
}

interface DisplayImage extends ImageRecord {
  displayUrl: string;
}

export function ImageUploader({ entityType, entityId, onUpload }: ImageUploaderProps) {
  const [images, setImages] = useState<DisplayImage[]>([]);
  const [failedIds, setFailedIds] = useState<Set<number>>(new Set());
  const [saveError, setSaveError] = useState(false);
  const confirm = useConfirm();

  useEffect(() => {
    loadImages();
  }, [entityType, entityId]);

  async function loadImages() {
    const records = await getEntityImages(entityType, entityId);
    const withUrls: DisplayImage[] = [];
    for (const rec of records) {
      const displayUrl = await getImageSrc(rec.file_path);
      withUrls.push({ ...rec, displayUrl });
    }
    setImages(withUrls);
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const isPrimary = images.length === 0;
    setSaveError(false);
    try {
      await saveImage(entityType, entityId, file, isPrimary);
    } catch {
      setSaveError(true);
      return;
    } finally {
      e.target.value = "";
    }
    await loadImages();
    onUpload?.();
  }

  async function handleDelete(imageId: number) {
    if (!(await confirm({ title: "Delete image?", message: "This image will be permanently removed.", confirmLabel: "Delete", variant: "danger" }))) return;
    await deleteImage(imageId);
    await loadImages();
    onUpload?.();
  }

  async function handleSetPrimary(imageId: number) {
    await setImagePrimary(imageId, entityType, entityId);
    await loadImages();
    onUpload?.();
  }

  return (
    <div>
      {saveError && <p role="alert" className="text-sm text-danger">Photo not saved. Keep the original, check available storage and try again.</p>}
      <div className="flex items-center gap-3 flex-wrap">
        {images.map((img) => (
          <div key={img.id} className="relative group w-20 h-20">
            {failedIds.has(img.id) ? (
              <div className="w-20 h-20 rounded-lg border border-border bg-surface-alt flex items-center justify-center">
                <ImageIcon size={24} className="text-text-muted" />
              </div>
            ) : (
              <img
                src={img.displayUrl}
                alt={img.file_name}
                className="w-20 h-20 rounded-lg object-cover border border-border"
                onError={() => setFailedIds((prev) => new Set(prev).add(img.id))}
              />
            )}
            {img.is_primary === 1 && (
              <Star size={12} className="absolute top-1 left-1 text-warning fill-warning" />
            )}
            <div className="absolute inset-0 bg-black/50 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1">
              {img.is_primary !== 1 && (
                <button
                  onClick={() => handleSetPrimary(img.id)}
                  className="p-1 text-white hover:text-warning cursor-pointer"
                  title="Set as primary"
                >
                  <Star size={14} />
                </button>
              )}
              <button
                onClick={() => handleDelete(img.id)}
                className="p-1 text-white hover:text-danger cursor-pointer"
                title="Delete"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}

        <label className="w-20 h-20 rounded-lg border-2 border-dashed border-border hover:border-primary flex flex-col items-center justify-center cursor-pointer transition-colors text-text-muted hover:text-primary">
          <Upload size={18} />
          <span className="text-[10px] mt-1">Upload</span>
          <input
            type="file"
            className="hidden"
            accept="image/*"
            onChange={handleUpload}
          />
        </label>
      </div>
    </div>
  );
}
