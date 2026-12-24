-- Every row holds null here or a value the check already covered. Validating
-- doesn't block reads or writes.
ALTER TABLE "plot_points" VALIDATE CONSTRAINT "plot_points_target_position_check";
