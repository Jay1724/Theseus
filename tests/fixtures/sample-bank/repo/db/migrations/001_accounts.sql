CREATE TABLE accounts (
  account_no VARCHAR(20) PRIMARY KEY,
  balance NUMERIC(13, 2) NOT NULL,
  tier CHAR(1) NOT NULL
);
