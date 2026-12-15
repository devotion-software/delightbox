-- Runs once, when the MariaDB volume is first created.
CREATE DATABASE IF NOT EXISTS gallery_test;
GRANT ALL PRIVILEGES ON gallery_test.* TO 'gallery'@'%';
FLUSH PRIVILEGES;
