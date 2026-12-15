CREATE TABLE IF NOT EXISTS room_device_bindings (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '绑定记录编号',
 ticket_hash CHAR(64) CHARACTER SET ascii DEFAULT NULL COMMENT '兑换前的入屋票据摘要',
 token_hash CHAR(64) CHARACTER SET ascii DEFAULT NULL COMMENT '兑换后的小屋会话摘要',
 status_proof CHAR(101) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '仅核验家庭登录是否过期，不能登录或读取学习档案',
 PRIMARY KEY (id),
 UNIQUE KEY uq_device_ticket(ticket_hash),
 UNIQUE KEY uq_device_session(token_hash),
 CONSTRAINT fk_device_ticket FOREIGN KEY(ticket_hash) REFERENCES room_entry_tickets(ticket_hash) ON DELETE CASCADE,
 CONSTRAINT fk_device_session FOREIGN KEY(token_hash) REFERENCES social_sessions(token_hash) ON DELETE CASCADE,
 CONSTRAINT ck_device_parent CHECK ((ticket_hash IS NULL) <> (token_hash IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin COMMENT='已绑定家庭登录的入屋票据和小屋会话';
INSERT INTO sys_schema_migrations(version,description)
VALUES('1.6.5','家庭设备退出时同步停止小屋访问')
ON DUPLICATE KEY UPDATE description=VALUES(description);
