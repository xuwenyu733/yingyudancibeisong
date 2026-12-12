-- Update only the original sample wording. Never reset a custom target, reward or activation.
UPDATE "DailyTaskDef" SET "title" = '完成 3 道练习', "desc" = '学新词或复习都算，每题只记一次'
WHERE "id" = 'task-study-3' AND "title" = '今天练 3 个词' AND "desc" = '任意闯关答题 3 次' AND "target" = 3 AND "metric" = 'attempts';
UPDATE "DailyTaskDef" SET "title" = '答对 5 道题', "desc" = '新词和复习题都算'
WHERE "id" = 'task-correct-5' AND "title" = '答对 5 次' AND "desc" = '自评「模糊/认识」或答对累计 5 次' AND "target" = 5 AND "metric" = 'correct';
UPDATE "DailyTaskDef" SET "title" = '答对 3 道复习题', "desc" = '复习学过的单词，答对就计入'
WHERE "id" = 'task-review-3' AND "title" = '复习答对 3 个' AND "desc" = '到期复习里答对 3 次' AND "target" = 3 AND "metric" = 'review_correct';
