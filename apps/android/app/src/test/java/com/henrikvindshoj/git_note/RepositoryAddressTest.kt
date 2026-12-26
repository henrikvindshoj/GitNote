package com.henrikvindshoj.git_note

import com.henrikvindshoj.git_note.domain.RepositoryAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RepositoryAddressTest {
    @Test
    fun parsesSlugAndGitHubUrl() {
        assertEquals(
            RepositoryAddress("henrikvindshoj", "git-note-test-repo"),
            RepositoryAddress.parse("henrikvindshoj/git-note-test-repo"),
        )
        assertEquals(
            RepositoryAddress("henrikvindshoj", "git-note"),
            RepositoryAddress.parse("https://github.com/henrikvindshoj/git-note.git"),
        )
    }

    @Test
    fun rejectsUnsupportedAndTraversalAddresses() {
        assertNull(RepositoryAddress.parse("https://example.com/owner/repo"))
        assertNull(RepositoryAddress.parse("owner/../repo"))
        assertNull(RepositoryAddress.parse("owner/repo/extra"))
        assertNull(RepositoryAddress.parse(""))
    }
}
