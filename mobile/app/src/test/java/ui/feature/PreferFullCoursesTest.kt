package ac.undip.sso.ui.feature

import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.ErrorType
import ac.undip.sso.core.network.KulonCourse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PreferFullCoursesTest {
    private val full = ApiResult.Success(listOf(KulonCourse(id = 1, progress = 50.0)))
    private val light = ApiResult.Success(listOf(KulonCourse(id = 1)))
    private val error = ApiResult.Error(message = "offline", type = ErrorType.NETWORK)

    @Test
    fun `full payload wins over the light list`() {
        assertEquals(full, preferFullCourses(full, light))
    }

    @Test
    fun `light list stands in while the full payload is pending or failed`() {
        assertEquals(light, preferFullCourses(null, light))
        assertEquals(light, preferFullCourses(error, light))
    }

    @Test
    fun `an error surfaces only when no list is available`() {
        assertEquals(error, preferFullCourses(error, null))
        assertNull(preferFullCourses(null, null))
    }
}
