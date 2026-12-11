CREATE TABLE IF NOT EXISTS room_visit_policy (
  account_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL COMMENT '所选孩子对应的小屋账号',
  enabled BOOLEAN NOT NULL DEFAULT TRUE COMMENT '家长是否允许已确认的好友参观',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '设置更新时间 UTC',
  PRIMARY KEY (account_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='家长的小屋参观设置';

CREATE TABLE IF NOT EXISTS room_chat_review_receipts (
  message_id BIGINT UNSIGNED NOT NULL COMMENT '举报对应的消息编号',
  reviewer VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '运营审核员标识',
  outcome ENUM('reviewed','dismissed') NOT NULL COMMENT '结案结果',
  reviewed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '处理完成时间 UTC',
  PRIMARY KEY (message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='儿童社交举报审核回执';

INSERT INTO sys_schema_migrations(version,description)
VALUES('1.6.4','家长参观控制与举报处理回执')
ON DUPLICATE KEY UPDATE description=VALUES(description);
