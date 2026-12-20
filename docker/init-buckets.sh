#!/bin/sh
# Same bucket names as R2: photos (originals, previews, thumbnails), the nightly copy of
# originals, and database backups.
set -e
until echo "cluster.check" | weed shell -master=seaweedfs:9333 >/dev/null 2>&1; do sleep 1; done
for b in delightbox-photos delightbox-photos-backup delightbox-db-backups; do
  echo "s3.bucket.create -name $b" | weed shell -master=seaweedfs:9333
done
echo "s3.bucket.list" | weed shell -master=seaweedfs:9333
