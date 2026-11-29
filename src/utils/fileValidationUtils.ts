const ALLOWED_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'bmp',
  'heic',
  'heif',
  'avif',
]);

export interface FileValidationResult {
  valid: boolean;
  errorVi?: string;
  errorEn?: string;
}

export function validateImageUploadFile(
  file: Pick<File, 'name' | 'type'> & { size?: number }
): FileValidationResult {
  const mime = (file.type || '').trim().toLowerCase();
  const fileName = (file.name || '').trim().toLowerCase();
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1) : '';

  const hasValidMime = mime.startsWith('image/') && !mime.includes('svg');
  const hasValidExt = !ext || ALLOWED_IMAGE_EXTENSIONS.has(ext);

  if (!hasValidMime || !hasValidExt) {
    return {
      valid: false,
      errorVi: 'ERR-FILE-01: Định dạng tệp không hợp lệ. Vui lòng chỉ chọn tệp hình ảnh (PNG, JPG, WEBP).',
      errorEn: 'ERR-FILE-01: Invalid file format. Please select an image file only (PNG, JPG, WEBP).',
    };
  }

  return { valid: true };
}

const ALLOWED_AGENT_DOC_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'pdf',
]);

const MAX_AGENT_FILE_BYTES = 2.5 * 1024 * 1024; // 2.5 MB (~3.33 MB base64, well below Express 4MB limit)

export function validateAgentDocumentUploadFile(
  file: Pick<File, 'name' | 'type' | 'size'>
): FileValidationResult {
  const mime = (file.type || '').trim().toLowerCase();
  const fileName = (file.name || '').trim().toLowerCase();
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1) : '';

  const isAllowedImage =
    (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') &&
    (!ext || (ext !== 'svg' && ALLOWED_AGENT_DOC_EXTENSIONS.has(ext)));
  const isAllowedPdf = mime === 'application/pdf' && (!ext || ext === 'pdf');

  if (!isAllowedImage && !isAllowedPdf) {
    return {
      valid: false,
      errorVi: 'ERR-FILE-01: Chỉ hỗ trợ tệp ảnh (JPG, PNG, WEBP) hoặc PDF.',
      errorEn: 'ERR-FILE-01: Only image files (JPG, PNG, WEBP) or PDF documents are supported.',
    };
  }

  if (typeof file.size === 'number' && file.size > MAX_AGENT_FILE_BYTES) {
    return {
      valid: false,
      errorVi: 'ERR-FILE-02: Tệp đính kèm quá lớn (tối đa 2.5MB). Vui lòng chọn tệp nhẹ hơn.',
      errorEn: 'ERR-FILE-02: Attachment is too large (max 2.5MB). Please choose a smaller file.',
    };
  }

  return { valid: true };
}

