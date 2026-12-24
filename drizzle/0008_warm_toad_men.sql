CREATE TABLE "spoc_profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"organization" text,
	"designation" text,
	"group_name" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spoc_test_answers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"option_id" uuid,
	"is_correct" boolean DEFAULT false NOT NULL,
	"marks_awarded" integer DEFAULT 0 NOT NULL,
	"answered_at" timestamp with time zone NOT NULL,
	CONSTRAINT "spoc_test_answers_marks_nonneg" CHECK ("spoc_test_answers"."marks_awarded" >= 0)
);
--> statement-breakpoint
CREATE TABLE "spoc_test_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"test_id" uuid NOT NULL,
	"spoc_user_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"question_order" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"auto_submitted" boolean DEFAULT false NOT NULL,
	"score" integer,
	"total_marks" integer,
	"percent_bps" integer,
	"passed" boolean,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "spoc_test_attempts_number_positive" CHECK ("spoc_test_attempts"."attempt_number" >= 1),
	CONSTRAINT "spoc_test_attempts_score_range" CHECK ("spoc_test_attempts"."score" is null or ("spoc_test_attempts"."score" >= 0 and "spoc_test_attempts"."score" <= "spoc_test_attempts"."total_marks")),
	CONSTRAINT "spoc_test_attempts_graded_together" CHECK (("spoc_test_attempts"."submitted_at" is null) = ("spoc_test_attempts"."score" is null))
);
--> statement-breakpoint
CREATE TABLE "spoc_test_options" (
	"id" uuid PRIMARY KEY NOT NULL,
	"question_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"text" text NOT NULL,
	"is_correct" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spoc_test_questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"test_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"text" text NOT NULL,
	"marks" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "spoc_test_questions_marks_range" CHECK ("spoc_test_questions"."marks" between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "spoc_tests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"instructions" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"duration_minutes" integer DEFAULT 30 NOT NULL,
	"pass_percent" integer DEFAULT 40 NOT NULL,
	"max_attempts" integer DEFAULT 1 NOT NULL,
	"shuffle_questions" boolean DEFAULT true NOT NULL,
	"target_group" text,
	"available_from" timestamp with time zone,
	"available_until" timestamp with time zone,
	"total_marks" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "spoc_tests_status_check" CHECK ("spoc_tests"."status" in ('draft', 'published', 'closed', 'archived')),
	CONSTRAINT "spoc_tests_duration_range" CHECK ("spoc_tests"."duration_minutes" between 1 and 600),
	CONSTRAINT "spoc_tests_pass_range" CHECK ("spoc_tests"."pass_percent" between 0 and 100),
	CONSTRAINT "spoc_tests_attempts_range" CHECK ("spoc_tests"."max_attempts" between 1 and 20),
	CONSTRAINT "spoc_tests_window" CHECK ("spoc_tests"."available_from" is null or "spoc_tests"."available_until" is null or "spoc_tests"."available_until" > "spoc_tests"."available_from")
);
--> statement-breakpoint
ALTER TABLE "institute_settings" ADD COLUMN "spoc_login_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "spoc_profiles" ADD CONSTRAINT "spoc_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_profiles" ADD CONSTRAINT "spoc_profiles_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_answers" ADD CONSTRAINT "spoc_test_answers_attempt_id_spoc_test_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."spoc_test_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_answers" ADD CONSTRAINT "spoc_test_answers_question_id_spoc_test_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."spoc_test_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_answers" ADD CONSTRAINT "spoc_test_answers_option_id_spoc_test_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."spoc_test_options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_attempts" ADD CONSTRAINT "spoc_test_attempts_test_id_spoc_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."spoc_tests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_attempts" ADD CONSTRAINT "spoc_test_attempts_spoc_user_id_users_id_fk" FOREIGN KEY ("spoc_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_options" ADD CONSTRAINT "spoc_test_options_question_id_spoc_test_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."spoc_test_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_test_questions" ADD CONSTRAINT "spoc_test_questions_test_id_spoc_tests_id_fk" FOREIGN KEY ("test_id") REFERENCES "public"."spoc_tests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spoc_tests" ADD CONSTRAINT "spoc_tests_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "spoc_profiles_user_unique" ON "spoc_profiles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "spoc_profiles_group_idx" ON "spoc_profiles" USING btree ("group_name");--> statement-breakpoint
CREATE UNIQUE INDEX "spoc_test_answers_attempt_question_unique" ON "spoc_test_answers" USING btree ("attempt_id","question_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spoc_test_attempts_number_unique" ON "spoc_test_attempts" USING btree ("test_id","spoc_user_id","attempt_number");--> statement-breakpoint
CREATE INDEX "spoc_test_attempts_user_idx" ON "spoc_test_attempts" USING btree ("spoc_user_id");--> statement-breakpoint
CREATE INDEX "spoc_test_options_question_idx" ON "spoc_test_options" USING btree ("question_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "spoc_test_options_one_correct" ON "spoc_test_options" USING btree ("question_id") WHERE is_correct = true;--> statement-breakpoint
CREATE INDEX "spoc_test_questions_test_idx" ON "spoc_test_questions" USING btree ("test_id","position");--> statement-breakpoint
CREATE INDEX "spoc_tests_status_idx" ON "spoc_tests" USING btree ("status");