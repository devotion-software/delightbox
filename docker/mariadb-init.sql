-- Runs once, when the MariaDB volume is first created.
CREATE DATABASE IF NOT EXISTS gallery_test;
GRANT ALL PRIVILEGES ON gallery_test.* TO 'gallery'@'%';
FLUSH PRIVILEGES;
CREATE DATABASE IF NOT EXISTS gallery_e2e;
GRANT ALL PRIVILEGES ON gallery_e2e.* TO 'gallery'@'%';
FLUSH PRIVILEGES;
