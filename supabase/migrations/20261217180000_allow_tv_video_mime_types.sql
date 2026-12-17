-- Allow MP4, WebM, and MOV intro videos in the public 'photos' bucket (tv-intro-videos/ and players/ folders).
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/*', 'video/mp4', 'video/webm', 'video/quicktime']
WHERE id = 'photos';
