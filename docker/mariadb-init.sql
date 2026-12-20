-- Runs once, when the MariaDB volume is first created.
CREATE DATABASE IF NOT EXISTS delightbox_test;
GRANT ALL PRIVILEGES ON delightbox_test.* TO 'delightbox'@'%';
FLUSH PRIVILEGES;
CREATE DATABASE IF NOT EXISTS delightbox_e2e;
GRANT ALL PRIVILEGES ON delightbox_e2e.* TO 'delightbox'@'%';
FLUSH PRIVILEGES;
