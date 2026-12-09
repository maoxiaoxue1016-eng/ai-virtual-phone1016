// lib/permission-types.ts — 角色权限/隐私类型定义。

/** 授权结果（摄像头/麦克风使用三段式） */
export type PermissionValue = "allow" | "deny" | "once";

/** 可被授权的权限类型 */
export type PermissionType =
    | "camera"
    | "microphone"
    | "photos"
    | "files"
    | "location"
    | "music"
    | "reading"
    | "diary";

/** 相册授权（可按角色限制可选照片） */
export type PhotosPermission = {
    enabled: boolean;
    selectedIds?: string[];
};

/** 角色独立权限状态 */
export type CharacterPermissionState = {
    characterId: string;
    camera: PermissionValue;
    microphone: PermissionValue;
    photos: PhotosPermission;
    files: boolean;
    location: boolean;
    music: boolean;
    reading: boolean;
    diary: boolean;
    updatedAt: string;
};

/** 权限日志动作 */
export type PermissionLogAction = "request" | "grant" | "revoke" | "check" | "reset";

/** 权限日志结果 */
export type PermissionLogResult = "allow" | "deny" | "once" | "pending" | "granted" | "revoked" | "checked";

/** 权限日志条目 */
export type PermissionLogEntry = {
    id: string;
    characterId: string;
    permissionType: PermissionType;
    action: PermissionLogAction;
    result: PermissionLogResult;
    timestamp: string;
    detail?: string;
};

/** 生成默认权限状态（默认全部拒绝，隐私优先） */
export function createDefaultPermissionState(characterId: string): CharacterPermissionState {
    return {
        characterId,
        camera: "deny",
        microphone: "deny",
        photos: { enabled: false },
        files: false,
        location: false,
        music: false,
        reading: false,
        diary: false,
        updatedAt: new Date().toISOString(),
    };
}