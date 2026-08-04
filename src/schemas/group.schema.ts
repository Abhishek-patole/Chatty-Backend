import { z } from "zod";

export const CreateGroupSchema = z.object({
  name: z.string().min(1, "Group name is required").max(50, "Group name is too long"),
  members: z.array(z.string().min(1, "Invalid user ID")).min(1, "Select at least one member"),
  avatar: z.string().optional().nullable(),
});

export const UpdateGroupSchema = z.object({
  name: z.string().min(1, "Group name is required").max(50, "Group name is too long").optional(),
  avatar: z.string().optional().nullable(),
});

export const GroupMemberSchema = z.object({
  userId: z.string().min(1, "User ID is required"),
});

export type CreateGroupInput = z.infer<typeof CreateGroupSchema>;
export type UpdateGroupInput = z.infer<typeof UpdateGroupSchema>;
export type GroupMemberInput = z.infer<typeof GroupMemberSchema>;
